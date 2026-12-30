import type { GhCli } from './gh-cli';

/** 고를 수 있는 저장소 하나 */
export interface RepoRow {
  /** owner/이름 */
  readonly name: string;
  readonly closed: boolean;
  readonly about: string;
  /** 마지막으로 올린 때. 빈 저장소면 null */
  readonly at: string | null;
}

const PAGE = 100;
const PAGES = 3;
const WHO = 'owner,collaborator,organization_member';

/** 내가 볼 수 있는 저장소: 최근에 올린 차례로 300개까지. 한 쪽을 받을 때마다 알린다. 더 있으면 true */
export async function listRepos(
  gh: GhCli,
  onRows: (rows: readonly RepoRow[]) => void,
): Promise<boolean> {
  for (let page = 1; page <= PAGES; page++) {
    const got = await gh.api(
      `user/repos?sort=pushed&per_page=${PAGE}&page=${page}&affiliation=${WHO}`,
    );
    const rows = Array.isArray(got) ? (got as Row[]) : [];
    onRows(rows.filter((r) => typeof r?.full_name === 'string').map(rowOf));
    if (rows.length < PAGE) return false;
  }
  return true;
}

type Row = Readonly<Record<string, unknown>>;
const rowOf = (r: Row): RepoRow => ({
  name: String(r.full_name).slice(0, 140),
  closed: r.private === true,
  about: typeof r.description === 'string' ? r.description.slice(0, 200) : '',
  at: typeof r.pushed_at === 'string' ? r.pushed_at : null,
});
