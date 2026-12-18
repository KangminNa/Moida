import type { AiLoginRow, TaskRow } from '../task.tables';

// AI 로그인의 읽기 모양. 웹이 `import type`으로 가져온다 (객체설계 6장).
// 암호문(secret · nonce)은 받는 칸에 넣지 않는다: 화면으로 나가는 View는 그 칸을 읽을 수도 없다.

/** 진행 중인 웹 로그인 (콘솔). 주소는 주인에게만 보인다 */
export class AiSigninView {
  constructor(
    private readonly row: Readonly<Pick<TaskRow, 'id' | 'payload'>>,
    /** starting · open_url · waiting_code · verifying */
    private readonly step: string,
  ) {}

  toJSON() {
    const payload = (this.row.payload ?? {}) as Readonly<Record<string, unknown>>;
    const text = (v: unknown) => (typeof v === 'string' ? v : null);
    return {
      taskId: this.row.id,
      step: this.step,
      url: text(payload.url),
      /** Codex: 주소에서 입력할 코드 */
      userCode: text(payload.userCode),
    };
  }
}

/** 콘솔이 보는 도구 하나. 토큰은 담지 않는다 */
export class AiToolView {
  constructor(
    private readonly tool: string,
    /** 넣은 로그인. 아직 넣지 않았으면 null */
    private readonly row: Readonly<
      Pick<AiLoginRow, 'expires_at' | 'checked_at' | 'last_error' | 'method'>
    > | null,
    /** 토큰이 있고 만료 전인가 */
    private readonly connected: boolean,
    /** 진행 중인 웹 로그인. 없으면 null */
    private readonly signin: AiSigninView | null = null,
  ) {}

  toJSON() {
    const r = this.row;
    return {
      tool: this.tool,
      connected: this.connected,
      /** 로그인 방식: subscription(구독 로그인) · api_key. 넣지 않았으면 null */
      method: r?.method ?? null,
      expiresAt: r?.expires_at?.toISOString() ?? null,
      /** 마지막 연결 확인. null이면 확인 전 */
      checkedAt: r?.checked_at?.toISOString() ?? null,
      lastError: r?.last_error ?? null,
      signin: this.signin?.toJSON() ?? null,
    };
  }
}

/** 일하는 구독 CLI 하나 (엔진 목록 task/engines.json, 리팩토링 E1). 로그인 주소 · 자격의 모양은 싣지 않는다 */
export class EngineView {
  constructor(
    private readonly name: string,
    private readonly label: string,
    private readonly efforts: readonly string[],
    /** 고를 수 있는 모델 [값, 이름] (빈 값은 에이전트의 설정). null이면 직접 적는다 */
    private readonly models: readonly (readonly [string, string])[] | null,
    /** 빠름 · 보통 · 최고 등급의 모델 이름 (빈 글은 CLI 기본) */
    private readonly tiers: Readonly<Record<string, string>>,
    /** 구독 사용률 창 */
    private readonly windows: readonly string[],
    /** 웹 로그인 흐름: paste_code(브라우저의 코드를 붙여 넣음) · device_code(주소에서 코드를 입력) */
    private readonly flow: string,
    /** 관리자가 토큰을 직접 넣을 수 있는가 */
    private readonly token: boolean,
    /** API 키로도 돌 수 있으면 키의 이름 · 앞부분 (2026-12-01) */
    private readonly apiKey: { label: string; prefix: string } | null = null,
  ) {}

  toJSON() {
    return {
      name: this.name,
      label: this.label,
      efforts: [...this.efforts],
      models: this.models?.map(([value, label]) => ({ value, label })) ?? null,
      tiers: {
        fast: this.tiers.fast ?? '',
        normal: this.tiers.normal ?? '',
        best: this.tiers.best ?? '',
      },
      windows: [...this.windows],
      login: { flow: this.flow, token: this.token },
      apiKey: this.apiKey,
    };
  }
}

/** GET /api/ai/engines: 파일 순서 (첫 줄이 기본) */
export class EngineListView {
  constructor(private readonly engines: readonly EngineView[]) {}

  toJSON() {
    return { engines: this.engines.map((e) => e.toJSON()) };
  }
}

/** GET /api/ai */
export class AiToolListView {
  constructor(private readonly tools: readonly AiToolView[]) {}

  toJSON() {
    return { tools: this.tools.map((t) => t.toJSON()) };
  }
}

/** 맡긴 연결 확인이나 시작한 웹 로그인. 이미 기다리는 것이 있으면 그 작업이다 */
export class AiTestView {
  constructor(private readonly row: Readonly<Pick<TaskRow, 'id' | 'status'>>) {}

  toJSON() {
    return { taskId: this.row.id, status: this.row.status };
  }
}

/** 러너가 받는 토큰 (ai_login). MCP 도구의 모양이라 snake_case. REST로는 나가지 않는다. Codex는 auth.json 내용, 만료 null */
export class AiTokenView {
  constructor(
    readonly token: string,
    /** version: 로그인의 판. 바뀐 자격을 되돌려 쓸 때(ai_login_refresh) 함께 보낸다 */
    private readonly row: Readonly<Pick<AiLoginRow, 'expires_at' | 'version' | 'method'>>,
  ) {}

  toJSON() {
    return {
      token: this.token,
      /** subscription · api_key (2026-12-01): 러너가 CLI에 넘기는 길이 다르다 */
      method: this.row.method,
      expires_at: this.row.expires_at?.toISOString() ?? null,
      version: this.row.version,
    };
  }
}

/** ai_login_refresh의 답: 저장한 뒤의 판 */
export class AiLoginVersionView {
  constructor(private readonly row: Readonly<Pick<AiLoginRow, 'version'>>) {}

  toJSON() {
    return { version: this.row.version };
  }
}

/** 웹 로그인을 진행하는 러너에게 주는 답 (ai_signin). MCP라 snake_case */
export class AiSigninRelayView {
  constructor(
    private readonly row: Readonly<Pick<TaskRow, 'status'>>,
    /** 주인이 취소했다: 러너는 CLI를 끄고 끝낸다 */
    private readonly cancelled: boolean,
    /** 사람이 붙여 넣은 코드 (Claude). 한 번만 오고 서버에서 지운다 */
    private readonly code: string | null,
  ) {}

  toJSON() {
    return { code: this.code, cancelled: this.cancelled, status: this.row.status };
  }
}
