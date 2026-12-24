import {
  type Actor,
  Command,
  Conflict,
  NotFound,
  Operation,
  Read,
  Rule,
  RuleViolation,
  type Work,
} from '../../../apps/server/src/plugin-api';
import { repoOf } from './code-task';
import { tellPlanEnded } from './follow-notes';
import { PlanQueueView } from './follow-views';
import type { ForgeChecks } from './forge.gateway';
import { MERGE_ACTION, PULL_TARGET } from './operations';
import { keepPull, taken } from './outside-pulls';
import { type PlanAt, PlanPolicy, type PullFacts } from './plan.policy';
import { endPlan, livePlan } from './plan-rows';
import { isOn, liveRepair, openPull, sidesOf } from './repairs';
import { mergePlans, pulls } from './schema';
import type { MergePlanReason, MergePlanRow, PullRepairRow, PullRow } from './tables';
import { MergeReportedView, PullView } from './views';

// 머지 예약 (O6c 2026-12-24, docs/허브.md 5y): 사람이 PR의 커밋을 보고 예약하면 CI가 통과하고 의견이 모두 해결된 뒤 머지한다.
// 예약은 사람만 한다 (원칙 7): Moda의 도구에는 없다. 예약 뒤 Moda가 이어 고쳐 올린 커밋까지만 머지하고 다른 커밋이 올라오면 취소한다.
// 반복 작업 PlanJob이 stepPlan으로 한 걸음씩 보고, 머지는 지금의 MergeJob(merges.ts)이 한다

/** 사람이 보는 PR 하나 (잠근다) */
async function pullOf(work: Work, actor: Actor, id: string): Promise<PullRow> {
  const [pull] = await work.sql<PullRow[]>`
    SELECT * FROM code_github.pulls
    WHERE id = ${id} AND space_id = ${actor.requireSpace()} FOR UPDATE`;
  if (!pull) throw new NotFound('없는 PR이에요');
  return pull;
}

async function shown(work: Work, id: string): Promise<PullView> {
  const now = (await work.row(pulls, { id })) as PullRow;
  const { name } = await repoOf(work, now.space_id, now.repo_id);
  return new PullView(now, name, (await sidesOf(work, [now])).get(id));
}

type PlanInput = { id: string; headSha: string; chatId: string };

/** POST /api/p/code-github/pulls/:id/merge-plan { headSha, chatId } (관리자): 예약한다. 이미 예약했으면 그대로 */
export class PlanMerge extends Command<PlanInput> {
  readonly name = 'planMerge';
  readonly allow = Operation.OWNER;

  input(raw: unknown): PlanInput {
    return this.fields(raw, (f) => ({
      id: f.uuid('id'),
      headSha: f.text('headSha', 40),
      chatId: f.uuid('chatId'),
    }));
  }

  async run(work: Work, actor: Actor, input: PlanInput): Promise<PullView> {
    const pull = await pullOf(work, actor, input.id);
    if (await livePlan(work, pull.id)) return shown(work, pull.id);
    if (pull.status !== 'open')
      throw new Conflict('열려 있지 않은 PR이에요').because('pull_closed');
    if (pull.task_id)
      throw new RuleViolation('코드 작업이 연 PR은 승인 화면에서 머지해요').because('code_task');
    if (pull.head_sha !== input.headSha)
      throw new Conflict('그사이 새 커밋이 올라왔어요. 다시 보고 눌러 주세요').because(
        'head_changed',
      );
    if ((await liveRepair(work, pull.id))?.status === 'held')
      throw new Conflict('Moda가 고친 것을 먼저 보고 올려 주세요').because('held');
    await work.insertRows(mergePlans, {
      space_id: pull.space_id,
      pull_id: pull.id,
      planned_by: actor.id as string,
      planned_sha: pull.head_sha,
      head_sha: pull.head_sha,
      head_at: pull.head_at,
    });
    // 전에 연 PR이면 결과를 알릴 세션이 없다
    if (!pull.chat_id && (await work.follow.ready(pull.space_id, input.chatId)))
      await work.updateRows(pulls, { chat_id: input.chatId }, { id: pull.id });
    await work.withdrawApprovals(pull.space_id, PULL_TARGET, pull.id, MERGE_ACTION);
    return shown(work, pull.id);
  }
}

/** POST /api/p/code-github/pulls/:id/merge-plan/cancel (관리자) */
export class CancelPlan extends Command<{ id: string }> {
  readonly name = 'cancelPlan';
  readonly allow = Operation.OWNER;

  input(raw: unknown): { id: string } {
    return this.fields(raw, (f) => ({ id: f.uuid('id') }));
  }

  async run(work: Work, actor: Actor, input: { id: string }): Promise<PullView> {
    const pull = await pullOf(work, actor, input.id);
    if ((await livePlan(work, pull.id))?.status === 'merging')
      throw new Conflict('이미 머지하는 중이에요').because('merging');
    await endPlan(work, pull.id, 'person');
    return shown(work, pull.id);
  }
}

/** 반복 작업: 예약한 PR (서버 자신) */
export class ClaimPlans extends Read<Record<string, never>> {
  readonly name = 'claimPlans';
  readonly allow = Operation.SYSTEM;

  input(): Record<string, never> {
    return {};
  }

  async run(work: Work): Promise<PlanQueueView> {
    const rows = await work.sql<{ id: string; space_id: string; number: number; url: string }[]>`
      SELECT p.id, p.space_id, p.number, r.url
      FROM code_github.merge_plans m
      JOIN code_github.pulls p ON p.id = m.pull_id
      JOIN code_github.repos r ON r.id = p.repo_id
      WHERE m.status = 'waiting' AND p.status = 'open' ORDER BY m.id LIMIT 30`;
    return new PlanQueueView(rows);
  }
}

type StepInput = { pullId: string } & PullFacts;
const CHECKS: readonly ForgeChecks[] = ['success', 'pending', 'failure', 'none'];

/** GitHub에서 읽은 것으로 한 걸음: 기다리기 · 취소 · 머지로 넘기기 */
export class StepPlan extends Command<StepInput> {
  readonly name = 'stepPlan';
  readonly allow = Operation.SYSTEM;

  input(raw: unknown): StepInput {
    const { mergeable } = (raw ?? {}) as { mergeable?: unknown };
    return this.fields(raw, (f) => {
      const checks = f.text('checks', 10);
      return {
        pullId: f.uuid('pullId'),
        open: f.boolean('open'),
        headSha: f.text('headSha', 40),
        base: f.text('base', 255),
        mergeable: typeof mergeable === 'boolean' ? mergeable : null,
        blocking: f.integer('blocking', 0, 100_000),
        checks: CHECKS.find((c) => c === checks) ?? 'pending',
      };
    });
  }

  async run(work: Work, _actor: Actor, input: StepInput): Promise<MergeReportedView> {
    const pull = await openPull(work, input.pullId);
    const found = pull && (await livePlan(work, pull.id));
    if (!pull || !found) return new MergeReportedView(false);
    const plan = await this.advanced(work, found);
    const step = PlanPolicy.next(input, await this.standing(work, pull, plan));
    if ('cancel' in step) {
      await this.cancel(work, pull, input, step.cancel);
    } else if ('wait' in step) {
      if (plan.wait_for !== step.wait || plan.wait_count !== step.count)
        await work.updateRows(
          mergePlans,
          { wait_for: step.wait, wait_count: step.count, updated_at: Rule.now },
          { id: plan.id },
        );
    } else {
      await work.updateRows(
        mergePlans,
        { status: 'merging', updated_at: Rule.now },
        { id: plan.id },
      );
      await work.updateRows(
        pulls,
        {
          status: 'merging',
          merge_approval_id: null,
          merge_asked_at: Rule.now,
          merge_error: null,
          updated_at: Rule.now,
        },
        { id: pull.id },
      );
    }
    return new MergeReportedView(true);
  }

  /** Moda가 고쳐 올린 커밋까지 예약을 옮긴다. 예약하기 전에 올린 것은 사람이 그것을 두고 이 커밋을 고른 것이라 보지 않는다 */
  private async advanced(work: Work, plan: MergePlanRow): Promise<MergePlanRow> {
    const pushed = await work.sql<PullRepairRow[]>`
      SELECT * FROM code_github.pull_repairs
      WHERE pull_id = ${plan.pull_id} AND status = 'pushed' AND updated_at >= ${plan.created_at}
      ORDER BY id`;
    const head = PlanPolicy.reached(plan.head_sha, pushed);
    if (head === plan.head_sha) return plan;
    await work.updateRows(
      mergePlans,
      { head_sha: head, head_at: Rule.now, updated_at: Rule.now },
      { id: plan.id },
    );
    return { ...plan, head_sha: head, head_at: new Date() };
  }

  private async standing(work: Work, pull: PullRow, plan: MergePlanRow): Promise<PlanAt> {
    const repair = await liveRepair(work, pull.id);
    const { base } = await repoOf(work, pull.space_id, pull.repo_id);
    return {
      head: plan.head_sha,
      base,
      headMs: Date.now() - plan.head_at.getTime(),
      planMs: Date.now() - plan.created_at.getTime(),
      // CI가 막 떨어졌고 곧 맡길 것도 고치는 중으로 본다
      fixing: repair !== null || (pull.ci === 'failure' && isOn(pull, 'ci')),
      pushing: repair?.status === 'pushing',
    };
  }

  private async cancel(
    work: Work,
    pull: PullRow,
    seen: PullFacts,
    reason: MergePlanReason,
  ): Promise<void> {
    await endPlan(work, pull.id, reason);
    // 다시 예약할 때 새 커밋을 보게 한다
    if (reason === 'other_commit' && seen.headSha !== pull.head_sha)
      await keepPull(work, pull.space_id, await repoOf(work, pull.space_id, pull.repo_id), {
        ...taken(pull),
        headSha: seen.headSha,
      });
    await tellPlanEnded(work, pull, reason);
  }
}

/** 토큰이 없거나 GitHub가 거절해 볼 수 없다 */
export class BlindPlan extends Command<{ pullId: string }> {
  readonly name = 'blindPlan';
  readonly allow = Operation.SYSTEM;

  input(raw: unknown): { pullId: string } {
    return this.fields(raw, (f) => ({ pullId: f.uuid('pullId') }));
  }

  async run(work: Work, _actor: Actor, input: { pullId: string }): Promise<MergeReportedView> {
    const pull = await openPull(work, input.pullId);
    if (!pull || !(await endPlan(work, pull.id, 'unreadable'))) return new MergeReportedView(false);
    await tellPlanEnded(work, pull, 'unreadable');
    return new MergeReportedView(true);
  }
}
