import {
  type Actor,
  NotFound,
  Operation,
  Read,
  type Work,
} from '../../../apps/server/src/plugin-api';
import { repoOf } from './code-task';
import { sidesOf } from './repairs';
import { pulls } from './schema';
import type { PullRow } from './tables';
import { PullListView, PullView } from './views';

// PR 보기 (주인): 콘솔의 목록과 결재 화면의 PR 하나 (마지막 PR 검토와 함께, K3b-2)

type ListInput = { status: string | null; branch: string | null };

/** GET /api/p/code-github/pulls?status=&branch=: PR들 (주인). 최근 것부터 */
export class ListPulls extends Read<ListInput> {
  static readonly LIMIT = 100;
  readonly name = 'listPulls';
  readonly allow = Operation.OWNER;

  input(raw: unknown): ListInput {
    return this.fields(raw, (f) => ({
      status: f.optionalText('status', 20),
      branch: f.optionalText('branch', 255),
    }));
  }

  async run(work: Work, actor: Actor, input: ListInput): Promise<PullListView> {
    const rows = await work.sql<(PullRow & { repo_name: string })[]>`
      SELECT p.*, r.name AS repo_name FROM code_github.pulls p
      JOIN code_github.repos r ON r.id = p.repo_id
      WHERE p.space_id = ${actor.requireSpace()}
        ${input.status === null ? work.sql`` : work.sql`AND p.status = ${input.status}`}
        ${input.branch === null ? work.sql`` : work.sql`AND p.branch = ${input.branch}`}
      ORDER BY p.id DESC LIMIT ${ListPulls.LIMIT}`;
    const repairs = await sidesOf(work, rows);
    return new PullListView(rows.map((r) => new PullView(r, r.repo_name, repairs.get(r.id))));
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
    const repairs = await sidesOf(work, [row]);
    const { name } = await repoOf(work, space, row.repo_id);
    return new PullView(row, name, repairs.get(row.id));
  }
}
