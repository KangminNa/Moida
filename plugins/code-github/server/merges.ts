import {
  type Actor,
  Command,
  DomainEvent,
  Operation,
  Read,
  Rule,
  type Work,
} from '../../../apps/server/src/plugin-api';
import { tellMerged, tellPlanEnded } from './follow-notes';
import { MERGE_ACTION } from './operations';
import { endPlan, livePlan } from './plan-rows';
import { mergePlans, pulls } from './schema';
import type { PullRow } from './tables';
import { ConfirmedView, MergeQueueView, MergeReportedView } from './views';

// 머지 예약(O6c, merge-plans.ts)으로 온 PR도 같은 길로 머지한다: merge_approval_id가 비어 있고 결과는 예약에 적는다.
// 승인 = 머지 (Moida 2 S2 코드 공장, docs/운영.md 8.2): code.pr.merge가 승인되면 PR을 merging으로 둔다 (ConfirmMerge, 트랜잭션 안).
// 반복 작업 MergeJob이 merging PR을 잡아(claimMerges) 트랜잭션 밖에서 CI 상태를 보고 저장소 서비스에 머지한 뒤 결과를 적는다(reportMerge).
// 결과 이벤트(plugin.code_github.merge_confirmed: approvalId · outcome)는 머지가 끝났거나 못 할 때 한 번 남고, 그때 작업이 끝난다

const VERSION_MAX = 2_147_483_647;
/** CI가 도는 동안 기다리는 시간. 넘으면 떨어진 것으로 본다 */
export const MERGE_WAIT_MS = 30 * 60_000;

type GrantedInput = {
  approvalId: string;
  action: string;
  spaceId: string;
  targetId: string | null;
  targetVersion: number | null;
};

/**
 * task.approval.granted (코어가 돌림): code.pr.merge 결재면 승인한 판이 지금과 같은지 보고 PR을 merging으로 둔다.
 * 다르면(결재 뒤 다시 올림) 바로 실패를 남긴다. 머지는 MergeJob이 한다
 */
export class ConfirmMerge extends Command<GrantedInput> {
  readonly name = 'confirmMerge';
  readonly allow = Operation.SYSTEM;

  input(raw: unknown): GrantedInput {
    const r = (raw ?? {}) as { targetId?: unknown; targetVersion?: unknown };
    return this.fields(raw, (f) => ({
      approvalId: f.uuid('approvalId'),
      action: f.text('action', 100),
      spaceId: f.uuid('spaceId'),
      targetId: typeof r.targetId === 'string' ? f.uuid('targetId') : null,
      targetVersion:
        typeof r.targetVersion === 'number' ? f.integer('targetVersion', 0, VERSION_MAX) : null,
    }));
  }

  async run(work: Work, _actor: Actor, input: GrantedInput): Promise<ConfirmedView> {
    if (input.action !== MERGE_ACTION) return new ConfirmedView(false);
    const pull = input.targetId
      ? await work.row(pulls, { id: input.targetId, space_id: input.spaceId })
      : null;
    const problem = !pull
      ? '승인 요청의 PR을 찾을 수 없어요'
      : pull.version !== input.targetVersion
        ? '승인한 뒤 PR이 바뀌었어요 (다시 올린 버전을 승인해 주세요)'
        : pull.status !== 'open'
          ? '열린 PR이 아니에요'
          : null;
    if (pull && !problem) {
      await work.updateRows(
        pulls,
        {
          status: 'merging',
          merge_approval_id: input.approvalId,
          merge_asked_at: Rule.now,
          merge_error: null,
          updated_at: Rule.now,
        },
        { id: pull.id },
      );
      return new ConfirmedView(true);
    }
    work.record(
      new DomainEvent('plugin.code_github.merge_confirmed', 1, input.spaceId, {
        approvalId: input.approvalId,
        outcome: 'failed',
        error: problem,
      }),
    );
    return new ConfirmedView(true);
  }
}

/** 반복 작업: 머지를 기다리는 PR과 그 저장소 (서버 자신) */
export class ClaimMerges extends Read<Record<string, never>> {
  readonly name = 'claimMerges';
  readonly allow = Operation.SYSTEM;

  input(): Record<string, never> {
    return {};
  }

  async run(work: Work): Promise<MergeQueueView> {
    const rows = await work.sql<
      {
        id: string;
        number: number;
        head_sha: string;
        head_at: Date;
        merge_asked_at: Date;
        planned: boolean;
        url: string;
        base: string;
        space_id: string;
      }[]
    >`
      -- 예약한 머지는 사람이 본 커밋(예약의 head_sha)으로만 한다. 줄의 head는 그사이 다른 길로 바뀔 수 있다
      SELECT p.id, p.number, coalesce(m.head_sha, p.head_sha) AS head_sha, p.head_at,
        p.merge_asked_at, r.url, r.base, p.space_id, p.merge_approval_id IS NULL AS planned
      FROM code_github.pulls p JOIN code_github.repos r ON r.id = p.repo_id
      LEFT JOIN code_github.merge_plans m ON m.pull_id = p.id AND m.status = 'merging'
      WHERE p.status = 'merging' ORDER BY p.merge_asked_at LIMIT 10`;
    return new MergeQueueView(rows);
  }
}

const OUTCOMES = ['merged', 'failed', 'wait', 'back'] as const;
export type MergeOutcome = (typeof OUTCOMES)[number];
type ReportInput = { pullId: string; outcome: MergeOutcome; error: string | null };

/**
 * 반복 작업이 머지한 결과를 적는다: merged · failed(PR은 다시 open, 까닭을 남김) · wait(그대로, 다음 차례에 다시) ·
 * back(예약한 PR에 그사이 의견이나 커밋이 더해져 다시 기다린다)
 */
export class ReportMerge extends Command<ReportInput> {
  readonly name = 'reportMerge';
  readonly allow = Operation.SYSTEM;

  input(raw: unknown): ReportInput {
    return this.fields(raw, (f) => {
      const outcome = f.text('outcome', 10);
      return {
        pullId: f.uuid('pullId'),
        outcome: OUTCOMES.find((o) => o === outcome) ?? 'wait',
        error: f.optionalText('error', 500),
      };
    });
  }

  async run(work: Work, _actor: Actor, input: ReportInput): Promise<MergeReportedView> {
    const pull = await work.row(pulls, { id: input.pullId });
    if (pull?.status !== 'merging' || input.outcome === 'wait') return new MergeReportedView(false);
    const merged = input.outcome === 'merged';
    await work.updateRows(
      pulls,
      {
        status: merged ? 'merged' : 'open',
        merge_error: merged ? null : input.error,
        updated_at: Rule.now,
      },
      { id: pull.id },
    );
    await this.settlePlan(work, pull, input);
    if (!pull.merge_approval_id) return new MergeReportedView(true);
    work.record(
      new DomainEvent('plugin.code_github.merge_confirmed', 1, pull.space_id, {
        approvalId: pull.merge_approval_id,
        outcome: merged ? 'done' : 'failed',
        ...(merged ? {} : { error: input.error ?? '머지하지 못했어요' }),
      }),
    );
    return new MergeReportedView(true);
  }

  /** 머지 예약에 결과를 적고 알린다. 승인으로 하던 머지가 안 된 것이면 예약은 그대로 기다린다 */
  private async settlePlan(work: Work, pull: PullRow, input: ReportInput): Promise<void> {
    const plan = await livePlan(work, pull.id);
    if (!plan) return;
    if (input.outcome === 'failed') {
      if (plan.status !== 'merging') return;
      await endPlan(work, pull.id, 'refused');
      await tellPlanEnded(work, pull, 'refused', input.error);
      return;
    }
    const merged = input.outcome === 'merged';
    await work.updateRows(
      mergePlans,
      { status: merged ? 'merged' : 'waiting', updated_at: Rule.now },
      { id: plan.id },
    );
    if (merged) await tellMerged(work, pull);
  }
}
