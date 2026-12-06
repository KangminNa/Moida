import {
  type Actor,
  BaseJob,
  Command,
  ExternalFailure,
  Operation,
  type OwnCall,
  Read,
  Rule,
  type Work,
} from '../../../apps/server/src/plugin-api';
import { ForgeRefused, type ForgeSource } from './forge.gateway';
import { ForgeReviewGateway } from './forge-review.gateway';
import { ReviewFinding } from './review-finding';
import { pullReviews, pulls } from './schema';
import { MergeReportedView, PostQueueView } from './views';

// 판정을 GitHub로 옮기기 (K3b-2, docs/코드작업.md 9장): 관리자가 저장소에 켠 경우만(repos.review_post), 서버가 트랜잭션 밖에서.
// COMMENT 리뷰 하나(줄 댓글을 묶어서)와 PR의 요약 댓글 하나(푸시마다 같은 댓글을 고친다). APPROVE · REQUEST_CHANGES는 하지 않는다:
// 합치기는 Moida의 승인이 정한다 (원칙 7). 실패하면 failed로 남기고 다시 하지 않는다 (승인 카드의 판정은 그대로)

/** 옮길 검토 하나 (서버 자신만 본다) */
export type PostDue = {
  id: string;
  spaceId: string;
  url: string;
  number: number;
  headSha: string;
  round: number;
  verdict: string;
  next: string;
  summary: string;
  findings: unknown;
  summaryCommentId: number | null;
};

/** 반복 작업: 옮길 검토 (판정이 난 차례로 10개) */
export class ClaimPosts extends Read<Record<string, never>> {
  readonly name = 'claimPosts';
  readonly allow = Operation.SYSTEM;

  input(): Record<string, never> {
    return {};
  }

  async run(work: Work): Promise<PostQueueView> {
    const rows = await work.sql<PostDue[]>`
      SELECT v.id, v.space_id AS "spaceId", r.url, p.number, v.head_sha AS "headSha", v.round,
        v.verdict, v.next, v.summary, v.findings,
        p.summary_comment_id::float8 AS "summaryCommentId"
      FROM code_github.pull_reviews v
      JOIN code_github.pulls p ON p.id = v.pull_id
      JOIN code_github.repos r ON r.id = p.repo_id
      WHERE v.post_state = 'due'
      ORDER BY v.decided_at LIMIT 10`;
    return new PostQueueView(rows);
  }
}

type PostInput = {
  reviewId: string;
  ok: boolean;
  githubReviewId: number | null;
  summaryCommentId: number | null;
  error: string | null;
};

/** 옮긴 결과를 적는다. 요약 댓글 id는 PR에 (다음 회차가 같은 댓글을 고친다) */
export class ReportPost extends Command<PostInput> {
  readonly name = 'reportPost';
  readonly allow = Operation.SYSTEM;

  input(raw: unknown): PostInput {
    return this.fields(raw, (f) => ({
      reviewId: f.uuid('reviewId'),
      ok: f.boolean('ok'),
      githubReviewId: f.optionalInteger('githubReviewId', 1, Number.MAX_SAFE_INTEGER),
      summaryCommentId: f.optionalInteger('summaryCommentId', 1, Number.MAX_SAFE_INTEGER),
      error: f.optionalText('error', 500),
    }));
  }

  async run(work: Work, _actor: Actor, input: PostInput): Promise<MergeReportedView> {
    const review = await work.row(pullReviews, { id: input.reviewId });
    if (!review || review.post_state !== 'due') return new MergeReportedView(false);
    await work.updateRows(
      pullReviews,
      input.ok
        ? { post_state: 'posted', github_review_id: input.githubReviewId, posted_at: Rule.now }
        : { post_state: 'failed', post_error: input.error ?? '알 수 없는 실패' },
      { id: review.id, post_state: 'due' },
    );
    if (input.summaryCommentId !== null)
      await work.updateRows(
        pulls,
        { summary_comment_id: input.summaryCommentId },
        { id: review.pull_id },
      );
    return new MergeReportedView(true);
  }
}

/** 30초마다: 옮길 검토를 잡아(claimPosts) GitHub에 올리고(트랜잭션 밖) 결과를 적는다(reportPost) */
export class ReviewPostJob extends BaseJob {
  readonly name = 'review-post';

  constructor(private readonly forges: ForgeSource) {
    super();
  }

  async run(own: OwnCall): Promise<void> {
    const { reviews } = JSON.parse(JSON.stringify(await own('claimPosts', {}))) as {
      reviews: PostDue[];
    };
    for (const due of reviews) {
      const forge = await ForgeReviewGateway.of(this.forges, due.spaceId);
      if (!forge) {
        await own('reportPost', { reviewId: due.id, ok: false, error: 'GitHub 토큰이 없어요' });
        continue;
      }
      try {
        const findings = ReviewFinding.listOf(due.findings);
        const lines = findings.flatMap((f) => f.toLine() ?? []);
        const reviewId = await forge.postReview(
          due.url,
          due.number,
          due.headSha,
          ReviewPostJob.reviewBody(due, findings),
          lines,
        );
        const commentId = await forge.upsertSummary(
          due.url,
          due.number,
          due.summaryCommentId,
          ReviewPostJob.summaryBody(due, findings),
        );
        await own('reportPost', {
          reviewId: due.id,
          ok: true,
          githubReviewId: reviewId,
          summaryCommentId: commentId,
        });
      } catch (error) {
        if (!(error instanceof ForgeRefused || error instanceof ExternalFailure)) throw error;
        await own('reportPost', {
          reviewId: due.id,
          ok: false,
          error: String(error.message).slice(0, 500),
        });
      }
    }
  }

  private static verdictLine(due: PostDue): string {
    const what = due.verdict === 'pass' ? '통과' : '고칠 것 있음';
    const then =
      due.next === 'redo' ? '에이전트가 같은 브랜치에서 고쳐요' : '관리자의 머지 승인을 기다려요';
    return `Moida PR 검토 ${due.round}회차 · ${what} · ${then} (head ${due.headSha.slice(0, 7)})`;
  }

  /** 리뷰 본문: 판정 · 요약 · 줄이 없는 지적 */
  private static reviewBody(due: PostDue, findings: readonly ReviewFinding[]): string {
    const loose = findings.filter((f) => f.line === null).map((f) => `- ${f.label()}`);
    return [
      ReviewPostJob.verdictLine(due),
      '',
      due.summary,
      ...(loose.length ? ['', ...loose] : []),
    ]
      .join('\n')
      .slice(0, 60_000);
  }

  /** 요약 댓글: 가장 최근 회차의 판정과 지적 수 */
  private static summaryBody(due: PostDue, findings: readonly ReviewFinding[]): string {
    const count = (s: string) => findings.filter((f) => f.severity === s).length;
    return [
      `<!-- moida-review -->`,
      ReviewPostJob.verdictLine(due),
      '',
      due.summary,
      '',
      `must ${count('must')} · should ${count('should')} · nit ${count('nit')}`,
      '',
      '_Moida의 코드 검토 에이전트가 남긴 의견이에요. 머지는 관리자의 승인으로만 해요._',
    ]
      .join('\n')
      .slice(0, 60_000);
  }
}
