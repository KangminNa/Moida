import { ForgeGateway, ForgeRefused, type ForgeSource, type Json } from './forge.gateway';

/** GitHub에 열려 있는 PR 하나 */
export type OpenPull = {
  readonly number: number;
  readonly headSha: string;
  readonly title: string;
};

/** 번호로 읽은 PR 하나. 닫혔을 수도 있다 */
type ReadPull = OpenPull & {
  readonly branch: string;
  readonly base: string;
  readonly open: boolean;
};

// 바깥 PR 읽기 (code_pr_take)와 사람이 웹에서 여는 PR (O3b 2026-12-22, docs/허브.md 5o). 러너의 ForgePulls와 같은 규칙이다:
// 같은 브랜치의 열린 PR이 있으면 그것을 준다 (다시 눌러도 하나). 기준 브랜치로 합치는 것이 먼저이고, 합칠 곳을 바꾼 PR도 그 PR이다. 사람이 GitHub에서 고친 제목 · 본문은 덮지 않는다
export class ForgePullGateway extends ForgeGateway {
  /** 그 공간의 GitHub 길. 토큰이 없으면 null */
  static async of(source: ForgeSource, spaceId: string): Promise<ForgePullGateway | null> {
    const token = await source.token(spaceId);
    return token ? new ForgePullGateway(source.apiUrl, token) : null;
  }

  /** PR 하나의 지금 모습 */
  async read(repoUrl: string, number: number): Promise<ReadPull> {
    const pull = (await this.request('GET', `${this.repoPath(repoUrl)}/pulls/${number}`)) as Json;
    return {
      ...ForgePullGateway.pullOf(pull),
      branch: String((pull.head as Json | undefined)?.ref ?? ''),
      base: String((pull.base as Json | undefined)?.ref ?? ''),
      open: pull.state === 'open',
    };
  }

  async ensure(
    repoUrl: string,
    branch: string,
    base: string,
    title: string,
    body: string,
  ): Promise<OpenPull> {
    const repo = this.repoPath(repoUrl);
    const head = encodeURIComponent(`${repo.split('/')[2]}:${branch}`);
    const open = await this.request('GET', `${repo}/pulls?state=open&head=${head}&per_page=50`);
    const same = (Array.isArray(open) ? (open as Json[]) : []).filter(
      (p) => (p.head as Json | undefined)?.ref === branch,
    );
    const found = same.find((p) => (p.base as Json | undefined)?.ref === base) ?? same[0];
    const pull =
      found ??
      ((await this.request('POST', `${repo}/pulls`, { title, head: branch, base, body })) as Json);
    return ForgePullGateway.pullOf(pull, title);
  }

  private static pullOf(pull: Json, title = ''): OpenPull {
    const found = {
      number: Number(pull.number),
      headSha: String((pull.head as Json | undefined)?.sha ?? ''),
      title: String(pull.title ?? title).slice(0, 300),
    };
    if (!Number.isInteger(found.number) || !/^[0-9a-f]{40}$/.test(found.headSha))
      throw new ForgeRefused('GitHub가 준 PR을 읽지 못했어요');
    return found;
  }
}
