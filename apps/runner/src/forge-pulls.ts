import { pause } from './backoff';

/** 저장소 서비스가 거절함 (권한 · 저장소 없음 · 틀린 요청). 다시 해도 같다 */
export class PullRefused extends Error {}

// 러너가 여는 PR (코드 작업 4단계, Moida 2 S2부터 GitHub · Forgejo). push한 moida/<작업> 브랜치로 PR을 열고, 이미 있으면 본문만 고친다.
// GitHub는 draft PR(머지는 승인 뒤 서버가 검토 준비로 바꾸고 한다), Forgejo는 draft가 없어 보통 PR이다 (제목의 WIP는 머지를 막아 쓰지 않는다).
// 토큰은 code_credential로 받은 것이고 러너의 메모리에만 있다 (AI에게 가지 않는다). 칸 안에서는 나가는 프록시를 거친다
// (fetch가 HTTPS_PROXY를 쓰도록 칸에 NODE_USE_ENV_PROXY=1). 외부 라이브러리 없이 REST 두세 번이다.
export class ForgePulls {
  private static readonly TRIES = 3;
  private static readonly CALL_MS = 30_000;
  /** https://<호스트>/<owner>/<이름>[.git] */
  private static readonly REPO = /^https?:\/\/[^/@\s]+\/([^/\s]+)\/([^/\s]+?)(?:\.git)?$/;
  private static readonly BODY_MAX = 60_000;

  static readonly FORGEJO = 'forgejo';

  private constructor(
    private readonly apiUrl: string,
    private readonly token: string,
    private readonly owner: string,
    private readonly name: string,
    private readonly forgejo: boolean,
  ) {}

  /** 저장소 주소에서 owner · 이름을 읽는다. 모양이 틀리면 PullRefused */
  static of(apiUrl: string, token: string, repoUrl: string, forge = 'github'): ForgePulls {
    const found = ForgePulls.REPO.exec(repoUrl);
    if (!found) throw new PullRefused(`저장소 주소가 아니에요: ${repoUrl}`);
    return new ForgePulls(
      apiUrl.replace(/\/+$/, ''),
      token,
      found[1] as string,
      found[2] as string,
      forge === ForgePulls.FORGEJO,
    );
  }

  /**
   * branch → base의 PR을 연다. 같은 브랜치로 열린 PR이 있으면 그 본문을 고친다 (다시 한 일 · 응답을 잃은 재시도에도 PR은 하나).
   * 번호와 주소를 준다
   */
  async ensure(
    branch: string,
    base: string,
    title: string,
    body: string,
    signal?: AbortSignal,
  ): Promise<{ number: number; url: string }> {
    const text = body.slice(0, ForgePulls.BODY_MAX);
    // Forgejo의 목록은 head로 거르지 못해 열린 PR을 받아 브랜치로 찾는다
    const query = this.forgejo
      ? '/pulls?state=open&limit=50'
      : `/pulls?state=open&head=${encodeURIComponent(`${this.owner}:${branch}`)}`;
    const open = await this.call('GET', query, null, signal);
    const list = Array.isArray(open) ? (open as PullJson[]) : [];
    const found = this.forgejo ? list.find((p) => p.head?.ref === branch) : list[0];
    if (found) {
      await this.call('PATCH', `/pulls/${found.number}`, { body: text }, signal);
      return { number: found.number, url: found.html_url };
    }
    const made = (await this.call(
      'POST',
      '/pulls',
      { title, head: branch, base, body: text, ...(this.forgejo ? {} : { draft: true }) },
      signal,
    )) as PullJson;
    return { number: made.number, url: made.html_url };
  }

  private async call(
    method: string,
    path: string,
    payload: object | null,
    signal?: AbortSignal,
  ): Promise<unknown> {
    let wait = 1_000;
    for (let attempt = 1; ; attempt++) {
      let res: Response;
      try {
        res = await fetch(`${this.apiUrl}/repos/${this.owner}/${this.name}${path}`, {
          method,
          headers: {
            authorization: this.forgejo ? `token ${this.token}` : `Bearer ${this.token}`,
            accept: this.forgejo ? 'application/json' : 'application/vnd.github+json',
            ...(this.forgejo ? {} : { 'x-github-api-version': '2022-11-28' }),
            'user-agent': 'moida-runner',
            ...(payload ? { 'content-type': 'application/json' } : {}),
          },
          body: payload ? JSON.stringify(payload) : undefined,
          signal: AbortSignal.any([
            AbortSignal.timeout(ForgePulls.CALL_MS),
            ...(signal ? [signal] : []),
          ]),
        });
      } catch (error) {
        if (attempt >= ForgePulls.TRIES || signal?.aborted) throw error;
        await pause(wait, signal);
        wait *= 2;
        continue;
      }
      if (res.ok) return res.json();
      const message = await ForgePulls.messageOf(res);
      if (res.status >= 500 && attempt < ForgePulls.TRIES) {
        await pause(wait, signal);
        wait *= 2;
        continue;
      }
      throw new PullRefused(
        `${this.forgejo ? 'Forgejo' : 'GitHub'} ${method} ${path.split('?')[0]}: ${res.status} ${message}`,
      );
    }
  }

  private static async messageOf(res: Response): Promise<string> {
    const text = await res.text().catch(() => '');
    try {
      const body = JSON.parse(text) as { message?: unknown };
      if (typeof body.message === 'string') return body.message;
    } catch {
      // JSON이 아닌 답
    }
    return text.slice(0, 200);
  }
}

/** PR 응답 중 쓰는 칸 (GitHub · Forgejo 같은 이름) */
type PullJson = { number: number; html_url: string; head?: { ref?: string } };
