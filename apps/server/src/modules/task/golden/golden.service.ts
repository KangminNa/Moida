import { Injectable } from '@nestjs/common';
import {
  type Actor,
  AgentActor,
  Conflict,
  Database,
  EntityService,
  Idempotency,
  RuleViolation,
  type Sql,
  SystemActor,
  type VersionInput,
} from '../../platform';
import { ChatResult } from '../chat/chat-result.policy';
import { SkillQuery } from '../skill/skill.query';
import { CreateTaskInput } from '../task/task.input';
import { TaskService } from '../task/task.service';
import type { GoldenKindInput, ProposeGoldenInput } from './golden.input';
import { GoldenRuns } from './golden.policy';
import { GoldenQuery } from './golden.query';
import { GoldenBatchView, type GoldenTaskView } from './golden.view';
import { GoldenKinds } from './golden-kind.policy';
import { GoldenTask } from './golden-task';
import { GoldenTaskRepository } from './golden-task.repository';

// 골든 과제 쓰기 (Moda 2 S4a, docs/운영.md 6장 · D10): Moda의 후보 올리기(능력 task_golden_propose) · 관리자의 고르기 · 내리기 ·
// 묶음 열기(관리자의 "지금 돌리기" · 매주 한 번) · 돌린 일의 채점 일 · 매주 후보 고르기 일. 일은 TaskService.request로 만든다
// (같은 request_id는 일 하나라 두 번 불려도 같다)
@Injectable()
export class GoldenService extends EntityService<GoldenTask> {
  private static readonly WEEKLY = 'golden_weekly';

  constructor(
    db: Database,
    private readonly golden: GoldenQuery,
    private readonly tasks: TaskService,
    private readonly skills: SkillQuery,
  ) {
    super(db);
  }

  protected store(tx: Sql): GoldenTaskRepository {
    return new GoldenTaskRepository(tx);
  }

  /** Moda가 후보를 올린다: 대표의 일에서만, 후보(한 번에 통과한 최근 대화 회차)만, 내리지 않은 과제는 LIVE_MAX개까지 */
  async propose(
    actor: Actor,
    req: ProposeGoldenInput,
  ): Promise<ReturnType<GoldenTaskView['toJSON']>> {
    if (!(actor instanceof AgentActor) || actor.spaceId === null)
      throw new RuleViolation('골든 과제 후보는 Moda 에이전트의 일에서 올려요');
    const spaceId = actor.spaceId;
    if ((await this.golden.leadOf(new SystemActor(), spaceId)) !== actor.agentId)
      throw new RuleViolation('골든 과제 후보는 Moda 에이전트가 골라요');
    const now = new Date();
    const found = (await this.golden.candidates(new SystemActor(), spaceId, now)).find(
      (c) => c.id === req.taskId,
    );
    if (!found || found.agent_id === null)
      throw new RuleViolation(
        `후보는 최근 ${GoldenRuns.CANDIDATE_DAYS}일 안에 내가 맡겨 한 번에 통과한 대화 회차예요`,
      );
    const agentId = found.agent_id;
    return this.transaction(async (tx) => {
      const repo = new GoldenTaskRepository(tx);
      if (await repo.sourced(spaceId, req.taskId)) throw new Conflict('이미 골든 과제예요');
      if ((await repo.liveCount(spaceId)) >= GoldenRuns.LIVE_MAX)
        throw new RuleViolation(
          `골든 과제는 ${GoldenRuns.LIVE_MAX}개까지예요 (관리자가 내리면 자리가 나요)`,
        );
      const golden = GoldenTask.propose(
        {
          spaceId,
          sourceTaskId: req.taskId,
          agentId,
          title: found.title,
          instruction: found.instruction ?? '',
          criteria: req.criteria,
          note: req.note,
          kind: req.kind ?? GoldenKinds.ofPreset(found.preset),
        },
        now,
      );
      await repo.save(golden);
      return golden.view().toJSON();
    });
  }

  activate(actor: Actor, req: VersionInput): Promise<GoldenTask> {
    return this.changeCounted(actor, req, (g) => g.activate(new Date()));
  }

  /** 유형 바꾸기: 고른 과제면 새 유형의 한도 안에서만 */
  reclassify(actor: Actor, req: GoldenKindInput): Promise<GoldenTask> {
    return this.changeCounted(actor, req, (g) => g.reclassify(req.kind));
  }

  retire(actor: Actor, req: VersionInput): Promise<GoldenTask> {
    return this.changeAsOwner(actor, req, (g) => g.retire(new Date()));
  }

  /** 하나를 고치고, 고른 과제로 남으면 그 유형의 고른 과제가 ACTIVE_PER_KIND개를 넘지 않는지 같은 트랜잭션에서 센다 */
  private changeCounted(
    actor: Actor,
    req: { id: string; version: number },
    apply: (g: GoldenTask) => void,
  ): Promise<GoldenTask> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    return this.transaction(async (tx) => {
      const repo = new GoldenTaskRepository(tx);
      const golden = await repo.lock(spaceId, req.id);
      golden.assertVersion(req.version);
      apply(golden);
      if (
        golden.active &&
        (await repo.activeOfKind(spaceId, golden.kind, golden.id)) >= GoldenKinds.ACTIVE_PER_KIND
      )
        throw new RuleViolation(`고른 과제는 유형마다 ${GoldenKinds.ACTIVE_PER_KIND}개까지예요`);
      await repo.save(golden);
      return golden;
    });
  }

  /** 관리자의 "지금 돌리기": 고른 과제마다 K번 */
  async runNow(actor: Actor): Promise<GoldenBatchView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    return this.runBatch(spaceId, GoldenRuns.manual(new Date()));
  }

  /** 매주 한 번 (대화의 회차가 끝날 때 서버가 부른다): 그 주의 묶음이 없고 고른 과제가 있으면 연다 */
  async weekly(actor: Actor, spaceId: string, now: Date): Promise<void> {
    if (!(actor instanceof SystemActor)) throw new RuleViolation('서버 자신만 불러요');
    if ((await this.golden.active(actor, spaceId)).length === 0) return;
    const batch = GoldenRuns.weekly(now);
    const first = await this.transaction(async (tx) => {
      const once = new Idempotency(tx, spaceId, batch, GoldenService.WEEKLY);
      if (await once.previous()) return false;
      await once.remember({ batch });
      return true;
    });
    if (first) await this.runBatch(spaceId, batch);
  }

  /** 매주 한 번 후보 고르기: 대표가 있고 후보가 PICK_MIN개 이상이고 자리가 남았으면 대표에게 일 하나 (틀 golden-pick) */
  async pick(actor: Actor, spaceId: string, now: Date): Promise<void> {
    if (!(actor instanceof SystemActor)) throw new RuleViolation('서버 자신만 불러요');
    const lead = await this.golden.leadOf(actor, spaceId);
    if (
      lead === null ||
      (await this.golden.requested(actor, spaceId, GoldenRuns.pickId(spaceId, now)))
    )
      return;
    const taken = await this.golden.liveCount(actor, spaceId);
    const candidates = await this.golden.candidates(actor, spaceId, now);
    if (candidates.length < GoldenRuns.PICK_MIN || taken >= GoldenRuns.LIVE_MAX) return;
    const instruction = (await this.skills.prompts(actor, spaceId)).fill('golden-pick', {
      candidates: candidates
        .map(
          (c) =>
            `- task_id ${c.id} (유형 짐작 ${GoldenKinds.ofPreset(c.preset)}): ${c.title} — ${(c.instruction ?? '').replace(/\s+/g, ' ').slice(0, 200)}`,
        )
        .join('\n'),
      max: String(Math.min(GoldenRuns.PICK_MAX, GoldenRuns.LIVE_MAX - taken)),
      taken: String(taken),
    });
    await this.tasks.request(
      actor,
      spaceId,
      CreateTaskInput.from({
        requestId: GoldenRuns.pickId(spaceId, now),
        agentId: lead,
        title: '골든 과제 후보 고르기',
        instruction,
        priority: GoldenRuns.PRIORITY,
      }),
    );
  }

  /** 돌린 일이 끝났다: 검토 에이전트에게 채점 일 하나 (과제의 완료 조건, 틀 result-review). 검토 에이전트가 없으면 채점하지 않는다 */
  async score(actor: Actor, spaceId: string, taskId: string): Promise<void> {
    if (!(actor instanceof SystemActor)) throw new RuleViolation('서버 자신만 불러요');
    const run = await this.golden.taskOf(actor, spaceId, taskId);
    const mark = (run?.payload as { golden?: { id?: unknown; review?: unknown } } | null)?.golden;
    if (!run?.request_id || typeof mark?.id !== 'string' || mark.review === true) return;
    const golden = await this.golden.one(actor, spaceId, mark.id);
    const reviewer = await this.golden.reviewerOf(actor, spaceId);
    if (!golden || reviewer === null) return;
    const instruction = (await this.skills.prompts(actor, spaceId)).fill('result-review', {
      goal: null,
      message: golden.instruction,
      answer: ChatResult.textOf(run.result) || '-',
      criteria: golden.criteria.map((c) => `- ${c}`).join('\n'),
      mustNot: null,
      items: null,
      lessons: null,
    });
    await this.tasks.request(
      actor,
      spaceId,
      CreateTaskInput.from({
        requestId: GoldenRuns.reviewId(run.request_id),
        agentId: reviewer,
        title: `골든 채점: ${golden.title}`.slice(0, 200),
        instruction,
        priority: GoldenRuns.PRIORITY,
        payload: { golden: { ...mark, review: true } },
      }),
    );
  }

  private async runBatch(spaceId: string, batch: string): Promise<GoldenBatchView> {
    const actor = new SystemActor();
    const active = await this.golden.active(actor, spaceId);
    let made = 0;
    for (const golden of active)
      for (let k = 1; k <= GoldenRuns.K; k++) {
        await this.tasks.request(
          actor,
          spaceId,
          CreateTaskInput.from({
            requestId: GoldenRuns.runId(golden.id, batch, k),
            agentId: golden.agent_id,
            title: `골든: ${golden.title} (${k}/${GoldenRuns.K})`.slice(0, 200),
            instruction: golden.instruction,
            priority: GoldenRuns.PRIORITY,
            payload: { golden: { id: golden.id, batch, k } },
          }),
        );
        made += 1;
      }
    return new GoldenBatchView(batch, made);
  }
}
