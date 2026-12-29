// 앱에서 여는 PR의 서버 쪽 (docs/허브.md 5d-4장): code-github 플러그인의 /app/pulls 경로.
// GitHub 토큰은 서버에만 있고, 앱은 자기 기기의 토큰으로 부른다. 옛 서버에는 이 경로가 없어 404 · 403이 온다

/** 같은 서버의 REST 하나 (HubMcp.rest) */
export interface HubRest {
  rest(method: string, path: string, body?: object): Promise<RestAnswer>;
}
export interface RestAnswer {
  readonly status: number;
  readonly body: Readonly<Record<string, unknown>>;
}

/** 화면에 보이는 PR 하나 */
export interface PullSight {
  readonly id: string;
  readonly number: number;
  readonly url: string;
  readonly title: string;
  readonly status: 'open' | 'merging' | 'merged' | 'closed';
  /** success · pending · failure · none. 아직 모르면 null */
  readonly ci: string | null;
  readonly base: string | null;
  readonly follow: {
    readonly on: boolean;
    /** 몇 번째 고치는 중인가 */
    readonly attempt: number;
    readonly status: string | null;
    readonly failed: readonly string[];
  };
  /** 웹에서 머지를 예약했다 */
  readonly planned: boolean;
}

export interface PullWish {
  readonly chatId: string;
  readonly repo: string;
  readonly branch: string;
  readonly title: string;
  readonly body: string;
  readonly follow: boolean;
}

export interface PullRefusal {
  /** 서버로는 못 여니 사람이 자기 GitHub 로그인으로 여는 경우 */
  readonly byHand: boolean;
  readonly message: string;
}
export type PullAnswer = { readonly pull: PullSight | null } | { readonly refused: PullRefusal };

export class AppPulls {
  private static readonly PATH = '/api/p/code-github/app/pulls';
  /** 토큰이 없거나 플러그인을 쓸 수 없다 */
  private static readonly BY_HAND: readonly string[] = [
    'code_credential',
    'plugin_off',
    'plugin_grant',
    'plugin_broken',
  ];

  constructor(private readonly server: HubRest) {}

  look(repo: string, branch: string): Promise<PullAnswer> {
    const query = new URLSearchParams({ repo, branch });
    return this.ask('GET', `?${query}`);
  }

  /** 이미 열린 PR이 있으면 그 PR에 새 커밋을 알린다 */
  open(wish: PullWish): Promise<PullAnswer> {
    return this.ask('POST', '', wish);
  }

  follow(id: string, chatId: string, follow: boolean): Promise<PullAnswer> {
    return this.ask('PATCH', `/${id}`, { chatId, follow });
  }

  private async ask(method: string, path: string, body?: object): Promise<PullAnswer> {
    let answer: RestAnswer;
    try {
      answer = await this.server.rest(method, `${AppPulls.PATH}${path}`, body);
    } catch {
      return { refused: { byHand: false, message: '서버에 닿지 않아요' } };
    }
    const { status, body: got } = answer;
    if (status < 300) {
      const pull = 'pull' in got ? got.pull : got;
      return { pull: pull ? AppPulls.sight(pull as Row, got.base) : null };
    }
    const message = typeof got.message === 'string' ? got.message : '';
    const byHand =
      status === 403 || status === 404 || AppPulls.BY_HAND.includes(String(got.reason));
    return { refused: { byHand, message: message || `서버가 거절했어요 (${status})` } };
  }

  private static sight(row: Row, base: unknown): PullSight {
    const follow = row.follow ?? {};
    return {
      id: String(row.id),
      number: Number(row.number),
      url: String(row.url),
      title: String(row.title),
      status: row.status as PullSight['status'],
      ci: typeof row.ci === 'string' ? row.ci : null,
      base: typeof base === 'string' ? base : null,
      follow: {
        on: follow.on === true,
        attempt: Number(follow.attempt ?? 0),
        status: typeof follow.status === 'string' ? follow.status : null,
        failed: Array.isArray(follow.failed) ? follow.failed.map(String) : [],
      },
      planned: Boolean(row.mergePlan),
    };
  }
}

type Row = Readonly<Record<string, unknown>> & {
  readonly follow?: Readonly<Record<string, unknown>>;
};
