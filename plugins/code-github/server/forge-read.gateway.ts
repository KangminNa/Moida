import { ForgeGateway, ForgeRefused, type ForgeSource, type Json } from './forge.gateway';

/** 트리의 한 줄 */
export type TreeEntry = { path: string; type: 'file' | 'dir'; size: number | null };
/** 검색에 걸린 파일 하나와 걸린 조각 */
export type SearchHit = { path: string; fragments: string[] };

// Moda가 직접 보는 저장소 읽기 (2026-12-07, 대화에서 바로 보기): clone 없이 GitHub REST로 트리 · 파일 · 코드 검색만.
// 토큰은 서버에만 있고 AI는 답만 본다. 읽기 동작(repo_tree · repo_read · repo_search)이 트랜잭션 밖에서 부른다
export class ForgeReadGateway extends ForgeGateway {
  /** 트리는 이만큼까지 */
  static readonly TREE_MAX = 1000;
  /** 파일은 앞의 이만큼까지 (GitHub raw는 100MB까지 주지만 AI에게는 이만큼) */
  static readonly FILE_MAX = 200_000;
  /** 검색 결과 파일 수 */
  static readonly HITS_MAX = 30;

  /** 그 공간의 GitHub 길. 토큰이 없으면 null */
  static async of(source: ForgeSource, spaceId: string): Promise<ForgeReadGateway | null> {
    const token = await source.token(spaceId);
    return token ? new ForgeReadGateway(source.apiUrl, token) : null;
  }

  /** 가지(또는 커밋)의 트리 전체에서 path 아래만. GitHub가 잘랐거나 TREE_MAX를 넘으면 truncated */
  async tree(
    repoUrl: string,
    ref: string,
    path: string,
  ): Promise<{ entries: TreeEntry[]; truncated: boolean }> {
    const tree = (await this.request(
      'GET',
      `${this.repoPath(repoUrl)}/git/trees/${encodeURIComponent(ref)}?recursive=1`,
    )) as Json;
    const prefix = path ? `${path.replace(/\/+$/, '')}/` : '';
    const all = ((tree.tree as Json[] | undefined) ?? [])
      .filter((e) => String(e.path ?? '').startsWith(prefix))
      .map(
        (e): TreeEntry => ({
          path: String(e.path ?? ''),
          type: e.type === 'tree' ? 'dir' : 'file',
          size: typeof e.size === 'number' ? e.size : null,
        }),
      );
    return {
      entries: all.slice(0, ForgeReadGateway.TREE_MAX),
      truncated: tree.truncated === true || all.length > ForgeReadGateway.TREE_MAX,
    };
  }

  /** 파일 하나의 글 (raw). 폴더면 ForgeRefused */
  async file(repoUrl: string, path: string, ref: string): Promise<string> {
    const encoded = path.split('/').map(encodeURIComponent).join('/');
    const text = await this.send(
      'GET',
      `${this.repoPath(repoUrl)}/contents/${encoded}?ref=${encodeURIComponent(ref)}`,
      undefined,
      'application/vnd.github.raw',
    );
    // 폴더는 raw가 아니라 목록(JSON 배열)으로 온다
    if (text.startsWith('[') && text.includes('"type"')) {
      try {
        if (Array.isArray(JSON.parse(text))) throw new ForgeRefused(`폴더예요: ${path}`);
      } catch (error) {
        if (error instanceof ForgeRefused) throw error;
      }
    }
    return text;
  }

  /** GitHub 코드 검색 (기본 가지만, 분당 10번). 걸린 조각은 text_match의 fragment */
  async search(
    repoUrl: string,
    query: string,
    path: string,
  ): Promise<{ hits: SearchHit[]; truncated: boolean }> {
    const repo = this.repoPath(repoUrl).replace(/^\/repos\//, '');
    const q = [query, `repo:${repo}`, path ? `path:${path}` : ''].filter(Boolean).join(' ');
    const found = await this.send(
      'GET',
      `/search/code?per_page=${ForgeReadGateway.HITS_MAX}&q=${encodeURIComponent(q)}`,
      undefined,
      'application/vnd.github.text-match+json',
    );
    const body = (found ? JSON.parse(found) : {}) as Json;
    const items = (body.items as Json[] | undefined) ?? [];
    return {
      hits: items.slice(0, ForgeReadGateway.HITS_MAX).map((i) => ({
        path: String(i.path ?? ''),
        fragments: ((i.text_matches as Json[] | undefined) ?? [])
          .map((m) => String(m.fragment ?? '').slice(0, 500))
          .slice(0, 5),
      })),
      truncated: Number(body.total_count ?? 0) > items.length,
    };
  }
}
