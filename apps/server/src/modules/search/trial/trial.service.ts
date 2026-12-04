import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseService,
  Database,
  Forbidden,
  Idempotency,
  NotFound,
  RuleViolation,
  type Sql,
} from '../../platform';
import { LoopQuery } from '../loop/loop.query';
import { SearchQuery } from '../query/search.query';
import { Rule } from '../rule/rule';
import { RuleRepository } from '../rule/rule.repository';
import { Weights } from '../rule/weights';
import { WeightsRepository } from '../rule/weights.repository';
import type { TrialCreatedBy } from '../search.tables';
import { Trial } from './trial';
import type { OpenTrialInput, ProposeTrialInput, TrialDecideInput } from './trial.input';
import { TrialRepository } from './trial.repository';
import type { ArmSignals, TrialRules } from './trial-rules.policy';

// 견주기 쓰기 (docs/검색.md 6장 ③ ④ ⑤ · 13c).
// 열기: 관리자(POST api/search/trials) · 제안 일(MCP propose_search_trial, 그 루프 일의 작업 토큰만). 끝나지 않은 견주기는 공간에 하나 (409 trial_open).
//   AI는 관리자가 쓴 규칙을 내리거나 같은 종류 · 낱말로 덮지 못한다 (422 owner_rule, 원칙 3). AI 규칙과 겹치면 그 규칙을 내릴 것에 더한다
// 견주기 · 시범의 결과는 서버(LoopJob)가 적는다. 반영은 관리자만 (원칙 7):
//   반영은 내릴 규칙 retired · 더할 규칙 active · 가중치 새 판(지금 값 + 후보 값)을 견주기와 한 트랜잭션에 쓴다.
//   그래서 이 서비스는 규칙 · 가중치 판의 저장소도 쓴다 (SearchService와 같은 예외, search/CLAUDE.md)
@Injectable()
export class TrialService extends BaseService {
  private static readonly OPEN = 'search_trial_open';

  constructor(
    db: Database,
    private readonly loops: LoopQuery,
    private readonly searches: SearchQuery,
  ) {
    super(db);
  }

  open(actor: Actor, req: OpenTrialInput): Promise<Trial> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    return this.transaction(async (tx) => {
      const store = new TrialRepository(tx);
      const once = new Idempotency(tx, actor.id ?? spaceId, req.requestId, TrialService.OPEN);
      const before = await once.previous();
      if (before) return store.load(spaceId, String(before.trialId));
      const trial = await TrialService.build(
        store,
        spaceId,
        req.fields,
        'owner',
        null,
        req.skipPilot,
      );
      await store.save(trial);
      await once.remember({ trialId: trial.id });
      return trial;
    });
  }

  async proposeByAgent(actor: Actor, req: ProposeTrialInput): Promise<Trial> {
    const taskId = actor.runTask();
    if (taskId === null || !actor.mayRead(req.runId))
      throw new Forbidden('run', '이 제안 일의 작업 토큰이 아니에요');
    const spaceId = await this.loops.tuneSpace(actor, req.runId);
    return this.transaction(async (tx) => {
      const store = new TrialRepository(tx);
      const trial = await TrialService.build(store, spaceId, req.fields, 'ai', taskId, false);
      await store.save(trial);
      return trial;
    });
  }

  /** 견주기 결과 (서버) */
  compared(
    actor: Actor,
    spaceId: string,
    trialId: string,
    result: ReturnType<typeof TrialRules.compare>,
  ): Promise<void> {
    actor.assertOwnerOrSystem();
    return this.transaction(async (tx) => {
      const store = new TrialRepository(tx);
      const trial = await store.lock(spaceId, trialId);
      trial.compared(result, new Date());
      await store.save(trial);
    });
  }

  /** 시범 결과 (서버) */
  piloted(
    actor: Actor,
    spaceId: string,
    trialId: string,
    signals: { now: ArmSignals; pilot: ArmSignals },
  ): Promise<void> {
    actor.assertOwnerOrSystem();
    return this.transaction(async (tx) => {
      const store = new TrialRepository(tx);
      const trial = await store.lock(spaceId, trialId);
      trial.piloted(signals, new Date());
      await store.save(trial);
    });
  }

  /** 반영 (관리자): won에서만. 규칙 · 가중치 판을 같은 트랜잭션에 */
  async adopt(actor: Actor, req: TrialDecideInput): Promise<Trial> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const current = await this.searches.ruleSet(spaceId);
    return this.transaction(async (tx) => {
      const store = new TrialRepository(tx);
      const trial = await store.lock(spaceId, req.id);
      trial.assertVersion(req.version);
      const now = new Date();
      trial.adopt(now);
      await TrialService.applyRules(tx, spaceId, trial, now);
      if (trial.weights !== null) {
        const sets = new WeightsRepository(tx);
        await sets.save(
          Weights.open(
            {
              spaceId,
              seq: await sets.nextSeq(spaceId),
              values: { ...current.weights, ...trial.weights },
              createdBy: trial.createdBy,
            },
            now,
          ),
        );
      }
      await store.save(trial);
      return trial;
    });
  }

  /** 버리기 (관리자) */
  drop(actor: Actor, req: TrialDecideInput): Promise<Trial> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    return this.transaction(async (tx) => {
      const store = new TrialRepository(tx);
      const trial = await store.lock(spaceId, req.id);
      trial.assertVersion(req.version);
      trial.drop(new Date());
      await store.save(trial);
      return trial;
    });
  }

  /** 견주기 한 줄을 만든다: 내릴 규칙은 쓰는 규칙이어야 하고, AI는 관리자의 규칙에 닿지 못한다 */
  private static async build(
    store: TrialRepository,
    spaceId: string,
    fields: OpenTrialInput['fields'],
    by: TrialCreatedBy,
    taskId: string | null,
    skipPilot: boolean,
  ): Promise<Trial> {
    const active = await store.activeRules(spaceId);
    const byId = new Map(active.map((r) => [r.id, r]));
    const retire = new Set(fields.retireRuleIds);
    for (const id of retire) {
      const rule = byId.get(id);
      if (!rule) throw new NotFound(`쓰고 있는 규칙이 아니에요: ${id}`);
      if (by === 'ai' && rule.created_by === 'owner') throw TrialService.ownerRule();
    }
    const trial = Trial.open(
      { spaceId, ...fields, retireRuleIds: [...retire], skipPilot, createdBy: by, taskId },
      new Date(),
    );
    // 같은 종류 · 낱말의 쓰는 규칙: 관리자의 것이면 AI는 덮지 못하고, 그 밖은 내릴 것에 더한다
    const same = new Map(active.map((r) => [`${r.kind}:${r.term}`, r]));
    const clash = trial.lines.flatMap((l) => {
      const rule = same.get(`${l.kind}:${l.term}`);
      return rule ? [rule] : [];
    });
    if (by === 'ai' && clash.some((r) => r.created_by === 'owner')) throw TrialService.ownerRule();
    if (clash.every((r) => retire.has(r.id))) return trial;
    return Trial.open(
      {
        spaceId,
        ...fields,
        retireRuleIds: [...new Set([...retire, ...clash.map((r) => r.id)])],
        skipPilot,
        createdBy: by,
        taskId,
      },
      new Date(),
    );
  }

  /** 반영: 내릴 규칙 → retired, 같은 종류 · 낱말의 쓰는 규칙도 내린 뒤 더할 규칙 → active */
  private static async applyRules(
    tx: Sql,
    spaceId: string,
    trial: Trial,
    now: Date,
  ): Promise<void> {
    const rules = new RuleRepository(tx);
    for (const id of trial.retireIds) {
      const rule = await rules.lockOrNull(spaceId, id);
      if (rule) {
        rule.setStatus('retired');
        await rules.save(rule);
      }
    }
    for (const line of trial.lines)
      await rules.save(
        Rule.open(
          {
            spaceId,
            kind: line.kind,
            term: line.term,
            value: line.value,
            createdBy: trial.createdBy,
            taskId: trial.taskId,
            adopted: true,
          },
          now,
        ),
      );
  }

  private static ownerRule(): RuleViolation {
    return new RuleViolation('관리자가 쓴 규칙은 AI가 내리거나 덮지 못해요').because('owner_rule');
  }
}
