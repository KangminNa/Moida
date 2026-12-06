import {
  type Actor,
  NotFound,
  Operation,
  Read,
  type Work,
} from '../../../apps/server/src/plugin-api';
import { repoOf } from './code-task';
import { pullReviews, pulls } from './schema';
import type { PullRow } from './tables';
import { PullListView, PullView, ReviewView } from './views';

// PR 보기 (주인): 콘솔의 목록과 결재 화면의 PR 하나 (마지막 PR 검토와 함께, K3b-2)

/** GET /api/p/code-github/pulls?status=: 러너가 연 PR (주인). 최근 것부터 */
export class ListPulls extends Read<{ status: string | null }> {
  static readonly LIMIT = 100;
  readonly name = 'listPulls';
  readonly allow = Operation.OWNER;

  input(raw: unknown): { status: string | null } {
    return this.fields(raw, (f) => ({ status: f.optionalText('status', 20) }));
  }

  async run(work: Work, actor: Actor, input: { status: string | null }): Promise<PullListView> {
    const rows = await work.sql<(PullRow & { repo_name: string })[]>`
      SELECT p.*, r.name AS repo_name FROM code_github.pulls p
      JOIN code_github.repos r ON r.id = p.repo_id
      WHERE p.space_id = ${actor.requireSpace()}
        ${input.status === null ? work.sql`` : work.sql`AND p.status = ${input.status}`}
      ORDER BY p.id DESC LIMIT ${ListPulls.LIMIT}`;
    return new PullListView(rows.map((r) => new PullView(r, r.repo_name)));
  }
}

/** GET /api/p/code-github/pulls/:id: PR 하나 (주인. 결재 화면이 code.pr.merge의 대상을 보여 줄 때) */
export class GetPull extends Read<{ id: string }> {
  readonly name = 'pull';
  readonly allow = Operation.OWNER;

  input(raw: unknown): { id: string } {
    return this.fields(raw, (f) => ({ id: f.uuid('id') }));
  }

  async run(work: Work, actor: Actor, input: { id: string }): Promise<PullView> {
    const space = actor.requireSpace();
    const row = await work.row(pulls, { id: input.id, space_id: space });
    if (!row) throw new NotFound('없는 PR이에요');
    // 마지막 검토 (K3b-2): 승인 카드에 판정 · 요약 · 남은 지적
    const [review] = await work.rows(
      pullReviews,
      { pull_id: row.id },
      { order: ['id desc'], limit: 1 },
    );
    return new PullView(
      row,
      (await repoOf(work, space, row.repo_id)).name,
      review ? new ReviewView(review) : null,
    );
  }
}
