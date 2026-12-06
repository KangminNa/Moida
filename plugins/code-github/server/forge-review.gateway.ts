import { ForgeGateway, type ForgeSource, type Json } from './forge.gateway';

/** 검토에 올릴 줄 댓글 하나 (GitHub 리뷰의 comments 칸) */
export type ForgeLineComment = {
  path: string;
  line: number;
  side: 'LEFT' | 'RIGHT';
  start_line?: number;
  start_side?: 'LEFT' | 'RIGHT';
  body: string;
};

// AI PR 검토의 GitHub 읽기 · 올리기 (K3b-2, docs/코드작업.md 9장). 토큰은 서버에만 있고 AI는 이 길의 답만 본다.
// 읽기는 code_pr_read(트랜잭션 밖의 읽기 동작)가, 올리기는 ReviewPostJob(트랜잭션 밖)이 부른다.
// 올리기는 COMMENT 리뷰와 요약 댓글 하나뿐이다: APPROVE · REQUEST_CHANGES · 머지는 하지 않는다 (원칙 7, 머지는 관리자의 승인)
export class ForgeReviewGateway extends ForgeGateway {
  /** diff는 앞의 이만큼까지 (넘으면 잘렸다고 알린다) */
  static readonly DIFF_MAX = 200_000;
  /** 바뀐 파일 목록은 100개씩 이만큼만 (300개) */
  private static readonly FILE_PAGES = 3;
  /** 실패한 체크의 끝부분 */
  private static readonly LOG_TAIL = 4_000;
  private static readonly TEXT_MAX = 500;

  /** 그 공간의 GitHub 길. 토큰이 없으면 null */
  static async of(source: ForgeSource, spaceId: string): Promise<ForgeReviewGateway | null> {
    const token = await source.token(spaceId);
    return token ? new ForgeReviewGateway(source.apiUrl, token) : null;
  }

  /** PR의 제목 · 본문 · 브랜치 · head · 바뀐 줄 수 */
  async pull(repoUrl: string, number: number): Promise<Json> {
    const p = (await this.request('GET', `${this.repoPath(repoUrl)}/pulls/${number}`)) as Json;
    const head = (p.head as Json | undefined) ?? {};
    const base = (p.base as Json | undefined) ?? {};
    return {
      number: p.number,
      title: String(p.title ?? ''),
      body: String(p.body ?? '').slice(0, 20_000),
      state: p.state,
      merged: p.merged === true,
      head_ref: head.ref,
      head_sha: head.sha,
      base_ref: base.ref,
      additions: p.additions,
      deletions: p.deletions,
      changed_files: p.changed_files,
    };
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

  /** check run마다 이름 · 상태 · 결과, 실패한 것은 출력의 끝부분 (Actions 로그 대신 check run의 output) */
  async checkRuns(repoUrl: string, sha: string): Promise<Json[]> {
    const runs = (await this.request(
      'GET',
      `${this.repoPath(repoUrl)}/commits/${sha}/check-runs?per_page=100`,
    )) as Json;
    return ((runs.check_runs as Json[] | undefined) ?? []).map((r) => {
      const failed =
        r.status === 'completed' &&
        !['success', 'neutral', 'skipped'].includes(String(r.conclusion));
      const output = (r.output as Json | undefined) ?? {};
      const log = [output.title, output.summary, output.text]
        .filter((t) => typeof t === 'string' && t)
        .join('\n');
      return {
        name: r.name,
        status: r.status,
        conclusion: r.conclusion ?? null,
        ...(failed ? { log_tail: log.slice(-ForgeReviewGateway.LOG_TAIL) } : {}),
      };
    });
  }

  /** PR에 이미 달린 줄 댓글 (지난 회차의 지적이 풀렸는지 볼 때). 쓴 사람은 싣지 않는다 */
  async reviewComments(repoUrl: string, number: number): Promise<Json[]> {
    const rows = (await this.request(
      'GET',
      `${this.repoPath(repoUrl)}/pulls/${number}/comments?per_page=100`,
    )) as Json[];
    return (Array.isArray(rows) ? rows : []).map((c) => ({
      path: c.path,
      line: c.line ?? null,
      body: String(c.body ?? '').slice(0, ForgeReviewGateway.TEXT_MAX * 2),
      outdated: c.line === null || c.line === undefined,
    }));
  }

  /**
   * COMMENT 리뷰 하나 (줄 댓글을 묶어서). 줄이 diff 밖이라 GitHub가 받지 않으면(422) 줄 댓글 없이 본문만 올린다
   * (찾은 것은 본문에 이미 적혀 있다). 올린 리뷰의 id
   */
  async postReview(
    repoUrl: string,
    number: number,
    sha: string,
    body: string,
    comments: readonly ForgeLineComment[],
  ): Promise<number> {
    const path = `${this.repoPath(repoUrl)}/pulls/${number}/reviews`;
    const post = (lines: readonly ForgeLineComment[]) =>
      this.request('POST', path, { commit_id: sha, event: 'COMMENT', body, comments: lines });
    let made: Json;
    try {
      made = (await post(comments)) as Json;
    } catch (error) {
      if (comments.length === 0 || !/ 422:/.test(String((error as Error).message))) throw error;
      made = (await post([])) as Json;
    }
    return Number(made.id);
  }

  /** 요약 댓글 하나: 있으면 고치고, 없거나 지워졌으면 새로 단다. 댓글 id */
  async upsertSummary(
    repoUrl: string,
    number: number,
    commentId: number | null,
    body: string,
  ): Promise<number> {
    const repo = this.repoPath(repoUrl);
    if (commentId !== null) {
      try {
        await this.request('PATCH', `${repo}/issues/comments/${commentId}`, { body });
        return commentId;
      } catch (error) {
        // 사람이 지운 댓글이면 새로 단다
        if (!/ 404:/.test(String((error as Error).message))) throw error;
      }
    }
    const made = (await this.request('POST', `${repo}/issues/${number}/comments`, {
      body,
    })) as Json;
    return Number(made.id);
  }
}
