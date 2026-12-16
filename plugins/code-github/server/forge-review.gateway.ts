import { ForgeGateway, type ForgeSource, type Json } from './forge.gateway';

// PR의 바뀐 코드 읽기 (콘솔의 승인 카드 PullDiff, 2026-12-07). 토큰은 서버에만 있다.
// AI PR 검토의 읽기 · 올리기는 2026-12-16에 지웠다
export class ForgeReviewGateway extends ForgeGateway {
  /** diff는 앞의 이만큼까지 (넘으면 잘렸다고 알린다) */
  static readonly DIFF_MAX = 200_000;
  /** 바뀐 파일 목록은 100개씩 이만큼만 (300개) */
  private static readonly FILE_PAGES = 3;

  /** 그 공간의 GitHub 길. 토큰이 없으면 null */
  static async of(source: ForgeSource, spaceId: string): Promise<ForgeReviewGateway | null> {
    const token = await source.token(spaceId);
    return token ? new ForgeReviewGateway(source.apiUrl, token) : null;
  }

  /** 통째 diff (앞 DIFF_MAX까지) */
  async diff(repoUrl: string, number: number): Promise<{ diff: string; truncated: boolean }> {
    const text = await this.send(
      'GET',
      `${this.repoPath(repoUrl)}/pulls/${number}`,
      undefined,
      'application/vnd.github.diff',
    );
    return {
      diff: text.slice(0, ForgeReviewGateway.DIFF_MAX),
      truncated: text.length > ForgeReviewGateway.DIFF_MAX,
    };
  }

  /** 바뀐 파일과 파일마다 더한 · 지운 줄 수 (patch는 싣지 않는다: diff로 본다) */
  async files(repoUrl: string, number: number): Promise<Json[]> {
    const found: Json[] = [];
    for (let page = 1; page <= ForgeReviewGateway.FILE_PAGES; page++) {
      const rows = (await this.request(
        'GET',
        `${this.repoPath(repoUrl)}/pulls/${number}/files?per_page=100&page=${page}`,
      )) as Json[];
      const list = Array.isArray(rows) ? rows : [];
      for (const f of list)
        found.push({
          path: f.filename,
          status: f.status,
          additions: f.additions,
          deletions: f.deletions,
        });
      if (list.length < 100) break;
    }
    return found;
  }
}
