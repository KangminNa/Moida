import { BaseGateway, ExternalFailure } from '../../../apps/server/src/plugin-api';

/** 저장소 서비스가 거절함 (권한 · 바뀐 PR · CI 실패). 다시 해도 같다 */
export class ForgeRefused extends Error {}

/** CI 상태: 통과 · 도는 중 · 떨어짐 · CI 없음 */
export type ForgeChecks = 'success' | 'pending' | 'failure' | 'none';

/** 커밋 하나의 CI 상태와 미리 보기 주소 (CI가 남긴 커밋 상태 중 context에 preview가 든 것의 target_url) */
export class ForgeStatus {
  constructor(
    readonly checks: ForgeChecks,
    readonly preview: string | null,
  ) {}
}

type Json = Record<string, unknown>;

// 저장소 서비스 하나: 내 서버의 Forgejo (Moida 2 S2 코드 공장, docs/운영.md 8.2 · D3. GitHub는 Forgejo의 미러로만 쓰고 Moida는 부르지 않는다).
// 승인 = 머지: 서버는 승인한 PR의 head가 그대로인지, CI가 통과했는지 보고 squash로 머지한다. 트랜잭션 밖에서만 부른다 (MergeJob · CiJob)
export class ForgeGateway extends BaseGateway {
  protected readonly name = 'Forgejo';
  protected override readonly timeoutMs = 30_000;
  /** https://<호스트>/<owner>/<이름>[.git] */
  private static readonly REPO = /^https?:\/\/[^/@\s]+\/([^/\s]+)\/([^/\s]+?)(?:\.git)?$/;
  private static readonly URL_MAX = 500;

  constructor(
    private readonly apiUrl: string,
    private readonly token: string,
  ) {
    super();
  }

  /** CI 상태와 미리 보기: 하나라도 떨어지면 failure, 도는 것이 있으면 pending */
  async status(repoUrl: string, sha: string): Promise<ForgeStatus> {
    const repo = this.repoPath(repoUrl);
    const answer = (await this.request('GET', `${repo}/commits/${sha}/status`)) as Json;
    const statuses = (answer.statuses as Json[] | undefined) ?? [];
    const states = statuses.map((s) => String(s.state));
    const preview = statuses
      .filter((s) => /preview/i.test(String(s.context ?? '')))
      .map((s) => String(s.target_url ?? ''))
      .find((u) => /^https?:\/\/\S+$/.test(u) && u.length <= ForgeGateway.URL_MAX);
    const checks: ForgeChecks =
      states.length === 0
        ? 'none'
        : states.some((s) => ['failure', 'error'].includes(s))
          ? 'failure'
          : states.some((s) => s !== 'success' && s !== 'warning')
            ? 'pending'
            : 'success';
    return new ForgeStatus(checks, preview ?? null);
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
    await this.request('POST', `${repo}/pulls/${number}/merge`, {
      Do: 'squash',
      head_commit_id: sha,
    });
  }

  private repoPath(repoUrl: string): string {
    const found = ForgeGateway.REPO.exec(repoUrl);
    if (!found) throw new ForgeRefused(`저장소 주소가 아니에요: ${repoUrl}`);
    return `/repos/${found[1]}/${found[2]}`;
  }

  /** 부르기 하나. 4xx는 ForgeRefused(다시 해도 같다), 닿지 못함 · 5xx는 ExternalFailure */
  private async request(method: string, path: string, body?: object): Promise<unknown> {
    const answer = await this.call(async (signal) => {
      const res = await fetch(`${this.apiUrl}${path}`, {
        method,
        signal,
        headers: {
          authorization: `token ${this.token}`,
          accept: 'application/json',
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
