import { BaseGateway, ExternalFailure } from '../../../apps/server/src/plugin-api';

/** 저장소 서비스가 거절함 (권한 · 바뀐 PR · CI 실패). 다시 해도 같다 */
export class ForgeRefused extends Error {}

/** CI 상태: 통과 · 도는 중 · 떨어짐 · CI 없음 */
export type ForgeChecks = 'success' | 'pending' | 'failure' | 'none';

type Json = Record<string, unknown>;

// 저장소 서비스 하나 (Moida 2 S2 코드 공장, docs/운영.md 8.2 · D3): GitHub와 Forgejo(Gitea 호환 API)의 PR · CI 상태 · 머지.
// 승인 = 머지: 서버는 승인한 PR의 head가 그대로인지, CI가 통과했는지 보고 squash로 머지한다. 트랜잭션 밖에서만 부른다 (MergeJob).
// GitHub의 draft PR은 REST로 머지하지 못해 GraphQL로 먼저 "검토 준비"로 바꾼다. Forgejo는 draft 대신 제목의 WIP를 쓰지 않는다 (러너)
export class ForgeGateway extends BaseGateway {
  static readonly GITHUB = 'github';
  static readonly FORGEJO = 'forgejo';
  static readonly KINDS: readonly string[] = [ForgeGateway.GITHUB, ForgeGateway.FORGEJO];
  protected readonly name: string;
  protected override readonly timeoutMs = 30_000;
  /** https://<호스트>/<owner>/<이름>[.git] */
  private static readonly REPO = /^https?:\/\/[^/@\s]+\/([^/\s]+)\/([^/\s]+?)(?:\.git)?$/;

  constructor(
    private readonly kind: string,
    private readonly apiUrl: string,
    private readonly token: string,
  ) {
    super();
    this.name = kind === ForgeGateway.FORGEJO ? 'Forgejo' : 'GitHub';
  }

  /** CI 상태: 상태(status)와 GitHub의 check run을 함께 본다. 하나라도 떨어지면 failure, 도는 것이 있으면 pending */
  async checks(repoUrl: string, sha: string): Promise<ForgeChecks> {
    const repo = this.repoPath(repoUrl);
    const status = (await this.request('GET', `${repo}/commits/${sha}/status`)) as Json;
    const states = ((status.statuses as Json[] | undefined) ?? []).map((s) => String(s.state));
    if (this.kind === ForgeGateway.GITHUB) {
      const runs = (await this.request('GET', `${repo}/commits/${sha}/check-runs`)) as Json;
      for (const run of (runs.check_runs as Json[] | undefined) ?? [])
        states.push(
          run.status !== 'completed'
            ? 'pending'
            : ['success', 'neutral', 'skipped'].includes(String(run.conclusion))
              ? 'success'
              : 'failure',
        );
    }
    if (states.length === 0) return 'none';
    if (states.some((s) => ['failure', 'error'].includes(s))) return 'failure';
    if (states.some((s) => s !== 'success' && s !== 'warning')) return 'pending';
    return 'success';
  }

  /** 승인한 head 그대로인지 보고 squash로 머지한다. 이미 머지됐으면 그대로 끝 */
  async merge(repoUrl: string, number: number, sha: string): Promise<void> {
    const repo = this.repoPath(repoUrl);
    const pull = (await this.request('GET', `${repo}/pulls/${number}`)) as Json;
    if (pull.merged === true) return;
    if (String((pull.head as Json | undefined)?.sha ?? '') !== sha)
      throw new ForgeRefused(
        '승인한 뒤 PR에 새 커밋이 올라왔어요 (다시 올린 버전을 승인해 주세요)',
      );
    if (pull.state !== 'open') throw new ForgeRefused('닫힌 PR이에요');
    if (this.kind === ForgeGateway.FORGEJO) {
      await this.request('POST', `${repo}/pulls/${number}/merge`, {
        Do: 'squash',
        head_commit_id: sha,
      });
      return;
    }
    if (pull.draft === true) await this.ready(String(pull.node_id ?? ''));
    await this.request('PUT', `${repo}/pulls/${number}/merge`, { sha, merge_method: 'squash' });
  }

  /** GitHub draft PR → 검토 준비 (REST에는 이 길이 없다) */
  private async ready(nodeId: string): Promise<void> {
    const graphql = this.apiUrl.endsWith('/api/v3')
      ? `${this.apiUrl.slice(0, -3)}graphql`
      : `${this.apiUrl}/graphql`;
    const query =
      'mutation($id: ID!) { markPullRequestReadyForReview(input: { pullRequestId: $id }) { clientMutationId } }';
    const answer = (await this.send('POST', graphql, { query, variables: { id: nodeId } })) as Json;
    if (Array.isArray(answer.errors) && answer.errors.length > 0)
      throw new ForgeRefused(
        `draft PR을 검토 준비로 바꾸지 못했어요: ${JSON.stringify(answer.errors).slice(0, 200)}`,
      );
  }

  private repoPath(repoUrl: string): string {
    const found = ForgeGateway.REPO.exec(repoUrl);
    if (!found) throw new ForgeRefused(`저장소 주소가 아니에요: ${repoUrl}`);
    return `/repos/${found[1]}/${found[2]}`;
  }

  private request(method: string, path: string, body?: object): Promise<unknown> {
    return this.send(method, `${this.apiUrl}${path}`, body);
  }

  /** 부르기 하나. 4xx는 ForgeRefused(다시 해도 같다), 닿지 못함 · 5xx는 ExternalFailure */
  private async send(method: string, url: string, body?: object): Promise<unknown> {
    const answer = await this.call(async (signal) => {
      const res = await fetch(url, {
        method,
        signal,
        headers: {
          authorization:
            this.kind === ForgeGateway.FORGEJO ? `token ${this.token}` : `Bearer ${this.token}`,
          accept:
            this.kind === ForgeGateway.FORGEJO ? 'application/json' : 'application/vnd.github+json',
          'user-agent': 'moida',
          ...(body ? { 'content-type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      const text = await res.text();
      if (res.status >= 500) throw new ExternalFailure(`${this.name} ${res.status}`);
      return { status: res.status, ok: res.ok, text };
    });
    if (!answer.ok) {
      let message = answer.text.slice(0, 200);
      try {
        message = String((JSON.parse(answer.text) as Json).message ?? message);
      } catch {
        // JSON이 아닌 답
      }
      throw new ForgeRefused(`${this.name} ${method} ${answer.status}: ${message}`);
    }
    return answer.text ? JSON.parse(answer.text) : {};
  }
}
