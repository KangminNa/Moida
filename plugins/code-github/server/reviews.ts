import {
  Actor,
  Command,
  DomainEvent,
  NotFound,
  Operation,
  Rule,
  RuleViolation,
  type Work,
} from '../../../apps/server/src/plugin-api';
import { repoOf } from './code-task';
import { MERGE_ACTION, PULL_TARGET } from './operations';
import { ReviewFinding } from './review-finding';
import { pullReviews, pulls } from './schema';
import type { PullReviewRow, PullRow } from './tables';
import { ReviewOpenedView, VerdictView } from './views';

// AI PR 검토 (K3b-2, 2026-12-06, docs/코드작업.md 9장).
//   열기: 머지 승인(code.pr.merge)이 올라오면(task.approval.requested) 그 PR의 head에 검토 하나를 열고 code_review 일을 맡긴다.
//         일은 코드 검토 에이전트가, 만든 쪽과 다른 엔진이 있으면 그 엔진으로 맡는다 (코어 ReviewEngine, payload.reviewOf)
//   판정: code_pr_verdict(작업 토큰, 봉인한 reviewId만). fix면 회차가 남는 동안 기다리는 머지 승인을 수정 요청으로 돌려보내
//         원래 코드 일이 같은 브랜치에서 다시 고친다 (플러그인 API 0.31). pass나 회차가 끝나면 사람의 승인 카드에 요약이 붙는다.
//   머지는 늘 관리자의 승인이다. GitHub로 옮기는 것은 저장소에 켰을 때 서버가(ReviewPostJob), COMMENT로만

/** 돌려보낼 때 고칠 말의 길이 */
const NOTE_MAX = 4_000;

type RequestedInput = {
  approvalId: string;
  taskId: string | null;
  action: string;
  spaceId: string;
  targetKind: string | null;
  targetId: string | null;
};

/**
 * task.approval.requested (코어가 돌림): code.pr.merge면 그 PR의 지금 head에 검토를 연다. 같은 head는 한 번만,
 * 그 PR의 열린 옛 검토는 stale로 닫는다. 회차 = 그 PR에서 판정이 난 검토 수 + 1
 */
export class OpenReview extends Command<RequestedInput> {
  readonly name = 'openReview';
  readonly allow = Operation.SYSTEM;

  input(raw: unknown): RequestedInput {
    const r = (raw ?? {}) as { taskId?: unknown; targetKind?: unknown; targetId?: unknown };
    return this.fields(raw, (f) => ({
      approvalId: f.uuid('approvalId'),
      taskId: typeof r.taskId === 'string' ? f.uuid('taskId') : null,
      action: f.text('action', 100),
      spaceId: f.uuid('spaceId'),
      targetKind: typeof r.targetKind === 'string' ? f.text('targetKind', 100) : null,
      targetId: typeof r.targetId === 'string' ? f.uuid('targetId') : null,
    }));
  }

  async run(work: Work, _actor: Actor, input: RequestedInput): Promise<ReviewOpenedView> {
    if (input.action !== MERGE_ACTION || input.targetKind !== PULL_TARGET || !input.targetId)
      return new ReviewOpenedView(null);
    const space = input.spaceId;
    const pull = await work.row(pulls, { id: input.targetId, space_id: space });
    // 바깥 PR(연 코드 작업 없음, 2026-12-10)은 검토 일을 열지 않는다: 돌려보낼 코드 일이 없고 Moda가 읽고 올린 것이다
    if (!pull || pull.status !== 'open' || !pull.task_id) return new ReviewOpenedView(null);
    const same = await work.row(pullReviews, { pull_id: pull.id, head_sha: pull.head_sha });
    if (same) return new ReviewOpenedView(same.id);
    await work.updateRows(pullReviews, { state: 'stale' }, { pull_id: pull.id, state: 'open' });
    const [counted] = await work.sql<{ done: number }[]>`
      SELECT count(*)::int AS done FROM code_github.pull_reviews
      WHERE pull_id = ${pull.id} AND state = 'done'`;
    const round = (counted?.done ?? 0) + 1;
    await work.insertRows(pullReviews, {
      space_id: space,
      pull_id: pull.id,
      task_id: pull.task_id,
      approval_id: input.approvalId,
      head_sha: pull.head_sha,
      round,
    });
    const review = (await work.row(pullReviews, {
      pull_id: pull.id,
      head_sha: pull.head_sha,
    })) as PullReviewRow;
    work.record(OpenReview.requested(pull, review, (await repoOf(work, space, pull.repo_id)).name));
    return new ReviewOpenedView(review.id);
  }

  /** 검토 일 (code_review): 코드 검토 에이전트에게. reviewId는 작업 토큰의 읽기 허락으로 봉인된다 (task-kinds의 reads) */
  private static requested(pull: PullRow, review: PullReviewRow, repoName: string): DomainEvent {
    return new DomainEvent('task.task.requested', 1, pull.space_id, {
      requestId: `code-review:${review.id}`,
      kind: 'code_review',
      title: `PR 검토 · ${repoName} #${pull.number} (${review.round}회차)`.slice(0, 120),
      instruction: `에이전트가 연 PR을 머지 승인 전에 검토해요. review_id: ${review.id}, head_sha: ${review.head_sha}, ${review.round}회차`,
      agentId: null,
      payload: {
        reviewId: review.id,
        reviewOf: pull.task_id,
        pull_id: pull.id,
        ...(pull.work_item_id ? { work_item_id: pull.work_item_id } : {}),
      },
    });
  }
}

type VerdictInput = {
  reviewId: string;
  requestId: string;
  headSha: string;
  verdict: string;
  summary: string;
  findings: readonly ReviewFinding[];
  resolved: readonly string[];
};

/**
 * MCP code_pr_verdict: 검토의 판정 하나 (작업 토큰, 봉인한 reviewId만). 판정은 한 번이고, 같은 검토에 다시 부르면 처음 답을 준다.
 * head가 그사이 바뀌었으면 stale로 닫고 next: stale (새 head의 검토가 따로 열린다)
 */
export class PrVerdict extends Command<VerdictInput> {
  readonly name = 'prVerdict';
  readonly allow = Actor.AGENT;

  /** rounds: 수정 요청으로 돌려보낼 회차 수 (설정 reviewRounds, 기본 2). 넘으면 사람의 승인 카드로 */
  constructor(private readonly rounds: number) {
    super();
  }

  input(raw: unknown): VerdictInput {
    return this.fields(raw, (f) => ({
      reviewId: f.uuid('review_id'),
      requestId: f.text('request_id', 100),
      headSha: f.text('head_sha', 40),
      verdict: f.text('verdict', 10),
      summary: f.text('summary', 2000),
      findings: f.nestedList('findings', ReviewFinding.MAX).map((c) => ReviewFinding.from(c)),
      resolved: f.optionalTextList('resolved', 30, 500) ?? [],
    }));
  }

  async run(work: Work, actor: Actor, input: VerdictInput): Promise<VerdictView> {
    if (!actor.mayRead(input.reviewId)) throw new NotFound('없는 검토예요');
    const space = actor.requireSpace();
    const review = await work.row(pullReviews, { id: input.reviewId, space_id: space });
    if (!review) throw new NotFound('없는 검토예요');
    if (review.state !== 'open') return new VerdictView(review);
    const pull = (await work.row(pulls, { id: review.pull_id })) as PullRow;
    if (pull.head_sha !== review.head_sha || input.headSha !== review.head_sha) {
      await work.updateRows(pullReviews, { state: 'stale' }, { id: review.id, state: 'open' });
      return new VerdictView({ ...review, state: 'stale' });
    }
    if (input.verdict !== 'pass' && input.verdict !== 'fix')
      throw new RuleViolation('verdict는 pass · fix 중 하나예요');
    if (input.verdict === 'fix' && !input.findings.some((f) => f.blocks()))
      throw new RuleViolation('fix는 must · should 지적이 하나 이상 있어야 해요');
    let next: 'redo' | 'approval' = 'approval';
    if (input.verdict === 'fix' && review.round <= this.rounds) {
      const note = ReviewFinding.note(review.round, input.summary, input.findings).slice(
        0,
        NOTE_MAX,
      );
      const sent = await work.sendBackApprovals(
        space,
        PULL_TARGET,
        pull.id,
        MERGE_ACTION,
        actor.id ?? '',
        note,
      );
      // 사람이 그사이 이미 정했으면(돌려보낼 승인이 없음) 사람의 카드에 남긴다
      if (sent > 0) next = 'redo';
    }
    const repo = await repoOf(work, space, pull.repo_id);
    await work.updateRows(
      pullReviews,
      {
        state: 'done',
        verdict: input.verdict,
        summary: input.summary,
        findings: input.findings.map((f) => f.toJSON()),
        resolved: [...input.resolved],
        next,
        post_state: repo.review_post ? 'due' : null,
        decided_at: Rule.now,
      },
      { id: review.id, state: 'open' },
    );
    return new VerdictView((await work.row(pullReviews, { id: review.id })) as PullReviewRow);
  }
}
