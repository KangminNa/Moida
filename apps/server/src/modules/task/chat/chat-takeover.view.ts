// 세션 이어받기의 읽기 모양 (O5c 2026-12-23, docs/팀.md 8장)

export type TakeoverHead = {
  chatId: string | null;
  sessionId: string | null;
  title: string;
  ownerId: string | null;
  /** 그 세션이 아직 일하는 중인가 */
  working: boolean;
};
export type TakeoverTurn = { n: number; at: Date | null; ask: string; done: boolean };
export type TakeoverCode = {
  /** 그 코드가 있는 컴퓨터. 어디인지 모르면 null */
  hubId: string | null;
  folder: string;
  branch: string | null;
  /** 원격에 올라간 만큼 (platform RepoShip). 물어보지 못했으면 null */
  ship: {
    readonly remote: string | null;
    readonly branch: string | null;
    readonly pushed: boolean;
    readonly commits: number;
    readonly files: number;
  } | null;
};
export type TakeoverFromRow = {
  chat_id: string | null;
  session_id: string | null;
  title: string | null;
  owner_id: string | null;
  turn: number;
  hub_id?: string | null;
  path?: string | null;
  taker_id?: string | null;
};
/** 내 컴퓨터의 터미널에서 연 세션을 그대로 이어서 할 자리 (허브.md 5p-7). 내 컴퓨터라 경로를 싣는다 */
export type TakeoverGo = {
  hubId: string;
  path: string /** 그 도구가 붙인 번호 */;
  session: string;
};
/** 이어서 한 세션의 파일 (그 컴퓨터의 앱이 세션을 두는 폴더 아래). 터미널에서 다시 이을 때 쓴다 */
export type TakeoverBack = { hubId: string; path: string; tool: string; file: string };

/** 이어받기 전에 보는 원본: 고를 회차들과 코드의 자리. 남의 것이면 파일 이름 · 경로는 싣지 않는다 */
export class TakeoverView {
  constructor(
    private readonly head: TakeoverHead,
    private readonly turns: readonly TakeoverTurn[],
    private readonly code: TakeoverCode | null,
    private readonly go: TakeoverGo | null,
  ) {}

  toJSON() {
    return {
      ...this.head,
      /** 끝난 회차 가운데 마지막 (기본으로 고르는 것). 없으면 null */
      last: this.turns.filter((t) => t.done).at(-1)?.n ?? null,
      turns: this.turns.map((t) => ({ ...t, at: t.at?.toISOString() ?? null })),
      code: this.code && {
        hubId: this.code.hubId,
        folder: this.code.folder,
        branch: this.code.ship?.branch ?? this.code.branch,
        /** 원격 저장소의 주소 (호스트/이름) */
        repo: this.code.ship?.remote ?? null,
        state: TakeoverView.stateOf(this.code.ship),
        commits: this.code.ship?.commits ?? 0,
        files: this.code.ship?.files ?? 0,
      },
      go: this.go,
    };
  }

  /** ready 다 올라감 · part 빠지는 것이 있음 · none 원격에 없음 · unknown 확인하지 못함 */
  private static stateOf(ship: TakeoverCode['ship']): 'ready' | 'part' | 'none' | 'unknown' {
    if (ship === null) return 'unknown';
    if (ship.remote === null || !ship.pushed) return 'none';
    return ship.commits + ship.files > 0 ? 'part' : 'ready';
  }
}

/** 이어받은 관계: 이 세션이 이어받은 것과, 이 세션을 이어받은 대화들 */
export class TakeoverLinksView {
  constructor(
    private readonly from: TakeoverFromRow | null,
    private readonly by: readonly TakeoverFromRow[],
    private readonly back: TakeoverBack | null = null,
  ) {}

  toJSON() {
    return {
      from: this.from && TakeoverLinksView.line(this.from),
      by: this.by.map(TakeoverLinksView.line),
      back: this.back,
    };
  }

  private static line(r: TakeoverFromRow) {
    return {
      chatId: r.chat_id,
      sessionId: r.session_id,
      title: r.title ?? '제목 없음',
      ownerId: r.owner_id,
      turn: r.turn,
    };
  }
}
