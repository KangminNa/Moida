import { Injectable } from '@nestjs/common';
import {
  type Actor,
  AgentActor,
  Conflict,
  Database,
  EntityService,
  RuleViolation,
  type Sql,
  SystemActor,
  ToolTextTrials,
  type VersionInput,
} from '../../platform';
import { GoldenRuns } from '../golden/golden.policy';
import { GoldenQuery } from '../golden/golden.query';
import { SkillTrial } from '../skill/skill-trial.policy';
import { CreateTaskInput } from '../task/task.input';
import { TaskService } from '../task/task.service';
import type { GoldenTaskRow } from '../task.tables';
import { ConfigTarget } from './config-target';
import { ConfigTrial } from './config-trial';
import type { DropTrialInput, ProposeTrialInput } from './config-trial.input';
import { ConfigTrials } from './config-trial.policy';
import { ConfigTrialRepository } from './config-trial.repository';

// 설정 견주기 쓰기 (docs/운영.md 13.5 P7 · D27): 열기(관리자 · Moda 에이전트의 능력 task.trial.propose) · 승인(관리자, 골든 비교를
// 연다) · 반영(관리자: 설정을 바꾸는 것은 관리자의 누름이 승인이다, 원칙 3 · 7) · 거두기(관리자). 판정은 ConfigTrialRunService.
// 골든 일은 TaskService.request로 만든다 (같은 request_id는 일 하나라 두 번 불려도 같다)
@Injectable()
export class ConfigTrialService extends EntityService<ConfigTrial> {
  constructor(
    db: Database,
    private readonly golden: GoldenQuery,
    private readonly tasks: TaskService,
    private readonly toolTexts: ToolTextTrials,
  ) {
    super(db);
  }

  protected store(tx: Sql): ConfigTrialRepository {
    return new ConfigTrialRepository(tx);
  }

  /** 연다: 관리자는 콘솔에서, Moda는 자기 일에서 (proposed로 쌓이고 돌리는 것은 관리자가 승인한 뒤) */
  async propose(actor: Actor, req: ProposeTrialInput): Promise<ConfigTrial> {
    const agentCall = actor instanceof AgentActor;
    if (!agentCall) actor.assertOwner();
    const spaceId = actor.requireSpace();
    if (agentCall && (await this.golden.leadOf(new SystemActor(), spaceId)) !== actor.agentId)
      throw new RuleViolation('설정 견주기는 Moda 에이전트가 제안해요');
    const now = new Date();
    return this.transaction(async (tx) => {
      const repo = new ConfigTrialRepository(tx);
      const trial = ConfigTrial.propose(
        spaceId,
        req.fields,
        agentCall ? 'ai' : 'owner',
        agentCall ? (actor as AgentActor).taskId : null,
        now,
      );
      // 대상이 있는지 · 후보가 쓸 수 있는지는 여기서 한 번 본다 (승인할 때 다시 본다)
      await new ConfigTarget(tx, spaceId, this.toolTexts).check(trial, now);
      const open = await repo.openOf(spaceId, req.fields);
      if (open.same) throw new Conflict('같은 설정을 이미 견주고 있어요');
      if (open.count >= ConfigTrial.OPEN_MAX)
        throw new RuleViolation(`열린 견주기는 ${ConfigTrial.OPEN_MAX}개까지예요`);
      await repo.save(trial);
      return trial;
    });
  }

  /**
   * 승인한다 (관리자만): 후보를 다시 보고 지금 값을 적은 뒤, 그 에이전트의 고른 골든 과제를 새 쪽 · 지금 쪽으로 K번씩 돌린다.
   * 견줄 골든 과제가 없으면 422 (먼저 골든 과제를 고른다)
   */
  async approve(actor: Actor, req: VersionInput): Promise<ConfigTrial> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const now = new Date();
    const system = new SystemActor();
    let goldens: GoldenTaskRow[] = [];
    const trial = await this.transaction(async (tx) => {
      const repo = new ConfigTrialRepository(tx);
      const t = await repo.lock(spaceId, req.id);
      t.assertVersion(req.version);
      goldens = await this.golden.forAgent(system, spaceId, t.agentId, SkillTrial.GOLDENS_MAX);
      if (goldens.length === 0)
        throw new RuleViolation(
          '견줄 골든 과제가 없어요. 에이전트 › 골든 과제에서 먼저 골라 주세요',
        );
      t.start(await new ConfigTarget(tx, spaceId, this.toolTexts).check(t, now), now);
      await repo.save(t);
      return t;
    });
    try {
      await this.openRuns(system, spaceId, trial, goldens);
    } catch (e) {
      // 골든 일을 다 열지 못했으면 거둔다 (판정이 오지 않는 견주기를 남기지 않는다)
      await this.change(spaceId, { id: trial.id, version: trial.version }, (t) =>
        t.drop('골든 일을 열지 못했어요', new Date()),
      );
      throw e;
    }
    return trial;
  }

  /** 반영한다 (관리자만, 이긴 견주기 won만): 같은 트랜잭션에서 설정을 바꾼다 */
  async adopt(actor: Actor, req: VersionInput): Promise<ConfigTrial> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const now = new Date();
    return this.transaction(async (tx) => {
      const repo = new ConfigTrialRepository(tx);
      const trial = await repo.lock(spaceId, req.id);
      trial.assertVersion(req.version);
      trial.adopt(now);
      await new ConfigTarget(tx, spaceId, this.toolTexts).apply(trial, now);
      await repo.save(trial);
      return trial;
    });
  }

  /** 거둔다 (관리자만, 정하기 전 어디서나). 이미 연 골든 일은 그대로 끝난다 (판정은 버린다) */
  drop(actor: Actor, req: DropTrialInput): Promise<ConfigTrial> {
    return this.changeAsOwner(actor, req, (t) => t.drop(req.note, new Date()));
  }

  /** 과제마다 두 쪽 K번씩: 새 쪽은 payload.runtime(엔진 · 모델)이나 payload.configTrial(커넥터 · 지시문 틀 · 도구 설명)로 후보를 받는다 */
  private async openRuns(
    actor: Actor,
    spaceId: string,
    trial: ConfigTrial,
    goldens: readonly GoldenTaskRow[],
  ): Promise<void> {
    for (const arm of [SkillTrial.NEW, SkillTrial.NOW]) {
      const batch = ConfigTrials.batch(trial.id, arm);
      const fresh = arm === SkillTrial.NEW;
      const runtime =
        fresh && trial.kind === 'engine'
          ? { runtime: { tool: trial.candidate } }
          : fresh && trial.kind === 'model'
            ? { runtime: { model: trial.candidate } }
            : {};
      const mark = fresh
        ? {
            [ConfigTrials.MARK]: {
              id: trial.id,
              arm,
              kind: trial.kind,
              candidate: trial.candidate,
            },
          }
        : {};
      for (const golden of goldens)
        for (let k = 1; k <= GoldenRuns.K; k++)
          await this.tasks.request(
            actor,
            spaceId,
            CreateTaskInput.from({
              requestId: GoldenRuns.runId(golden.id, batch, k),
              agentId: golden.agent_id,
              title: `설정 비교 ${trial.kind} ${trial.candidate} (${arm}): ${golden.title}`.slice(
                0,
                200,
              ),
              instruction: golden.instruction,
              priority: GoldenRuns.PRIORITY,
              payload: { golden: { id: golden.id, batch, k }, ...runtime, ...mark },
            }),
          );
    }
  }
}
