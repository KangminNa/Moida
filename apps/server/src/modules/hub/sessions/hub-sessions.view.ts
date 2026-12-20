// 그 컴퓨터의 세션 가져오기 (L1 2026-12-20, docs/허브.md 5k). 표 행이 아니라 서버 메모리의 마지막 sessions.state다

/** 앱의 sessions.state 모양 (protocol.v1, 앱 core SessionState와 같다). 웹 세션 탭이 그대로 그린다 */
export interface HubSessionsState {
  readonly tools: readonly {
    readonly tool: string;
    readonly label: string;
    readonly files: number;
    readonly bytes: number;
    readonly due: number;
  }[];
  readonly recent: readonly {
    readonly tool: string;
    readonly name: string;
    readonly bytes: number;
    readonly at: string;
    readonly sent: boolean;
  }[];
  readonly busy: { readonly done: number; readonly total: number } | null;
  readonly last: {
    readonly at: string;
    readonly sent: number;
    readonly same: number;
    readonly failed: number;
    readonly stopped: string | null;
  } | null;
  readonly auto: {
    readonly on: boolean;
    readonly since: string | null;
    readonly tools: readonly string[];
    readonly nextAt: string | null;
    readonly cliToo: boolean;
  };
}

/** api/hubs/:id/sessions: 연결돼 있는가 · 앱이 마지막으로 알린 상태(없으면 null) · 그 때 */
export class HubSessionsView {
  constructor(
    private readonly online: boolean,
    private readonly state: HubSessionsState | null,
    private readonly at: Date | null,
  ) {}

  toJSON() {
    return {
      online: this.online,
      state: this.online ? this.state : null,
      at: this.online && this.at ? this.at.toISOString() : null,
    };
  }
}
