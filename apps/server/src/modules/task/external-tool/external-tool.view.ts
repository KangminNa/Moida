import type { ExternalToolRow } from '../task.tables';

// 외부 도구의 읽기 모양 (2차 7단계). 웹이 `import type`으로 가져온다 (객체설계 6장).
// 토큰은 어느 View에도 싣지 않는다: 화면은 있는지(hasSecret)만, 러너는 일을 빌릴 때 JobToolView의 머리글로만 받는다.
// OAuth 로그인(C1)도 상태만 싣는다 (연결됨 · 끝나는 때 · 로그인 필요 · 실패 까닭 · 로그인 서버). 토큰 · 검증값은 싣지 않는다.
// 관리자가 넣은 클라이언트(2026-11-29)는 client_id만 싣고 client_secret은 넣었는지(clientSecretSet)만.

/** 확인한 도구 한 줄 (도구 목록의 규칙이 만든다) */
interface CatalogLine {
  readonly name: string;
  readonly description: string;
  readonly risk: 'delete' | 'send' | 'pay' | 'ship' | null;
}

/** 관리 화면의 외부 도구 하나. agents는 이 도구를 허락한 에이전트 */
export class ExternalToolView {
  constructor(
    private readonly row: Readonly<ExternalToolRow>,
    private readonly agents: readonly { id: string; name: string }[],
    private readonly lines: (catalog: unknown) => readonly CatalogLine[],
  ) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      name: r.name,
      title: r.title,
      url: r.url,
      /** 로그인 방식 (C1): header(고정 토큰을 머리글에) · oauth(서버가 연 OAuth 로그인) */
      auth: r.auth,
      /** 토큰을 실을 머리글. null이면 토큰 없는 도구 (OAuth면 늘 null) */
      headerName: r.header_name,
      /** 토큰을 넣었는가 (값은 내보내지 않는다) */
      hasSecret: r.secret !== null,
      /** proposed(AI의 제안, 결재를 기다림) · active · off */
      status: r.status,
      note: r.note,
      proposedBy: r.proposed_by,
      agents: this.agents.map((a) => ({ id: a.id, name: a.name })),
      version: r.version,
      createdAt: r.created_at.toISOString(),
      updatedAt: r.updated_at.toISOString(),
      /**
       * 러너가 확인한 도구 목록 (2026-11-15 MCP 1단계). 확인하지 않았으면 빈 목록.
       * risk: 지우기 · 보내기 · 결제 · 배포에 쓰는 도구라 에이전트의 일에서 끈 까닭 (원칙 7, docs/MCP.md 13장)
       */
      catalog: this.lines(r.catalog),
      /**
       * 도구가 바뀌어 승인을 기다리는 새 목록 (C3, 2026-11-25). 있으면 이 커넥터는 일에 붙지 않는다.
       * 승인할 때 catalogChangedAt을 그대로 보낸다
       */
      catalogPending: r.catalog_pending ? this.lines(r.catalog_pending) : null,
      catalogChangedAt: r.catalog_changed_at?.toISOString() ?? null,
      /** 마지막 확인 · 실패 까닭 (성공이면 null) */
      checkedAt: r.checked_at?.toISOString() ?? null,
      checkError: r.check_error,
      /** 에이전트의 일에서 마지막으로 부른 때 · 실패 */
      lastUsedAt: r.last_used_at?.toISOString() ?? null,
      lastFailedAt: r.last_failed_at?.toISOString() ?? null,
      lastError: r.last_error,
      /** OAuth 로그인의 상태 (C1). header 방식이면 null */
      oauth: r.auth === 'oauth' ? ExternalToolView.oauth(r) : null,
      /**
       * 로컬(npm) 커넥터 (검색 S8 (a)): 내 컴퓨터 러너가 npx로 띄운다. 원격이면 null.
       * 환경 변수는 이름과 값을 넣었는지만 (값은 내보내지 않는다), integrity는 처음 확인한 패키지의 것
       */
      local:
        r.transport === 'stdio'
          ? {
              package: r.package ?? '',
              args: Array.isArray(r.args) ? (r.args as string[]) : [],
              envNames: [...r.env_names],
              hasEnv: r.env !== null,
              integrity: r.integrity,
            }
          : null,
    };
  }

  private static oauth(r: Readonly<ExternalToolRow>) {
    const issuer = (r.oauth as { issuer?: unknown } | null)?.issuer;
    return {
      /** 로그인해서 토큰을 쥐고 있음 */
      connected: r.token !== null,
      /** 토큰이 없어 관리자가 로그인해야 함 (처음 · 갱신이 거절됨 · 갱신 토큰 없이 끝남) */
      needsLogin: r.token === null,
      /** 접근 토큰이 끝나는 때 (서버가 그 전에 갱신한다). 모르면 null */
      expiresAt: r.token_expires_at?.toISOString() ?? null,
      /** 마지막 로그인 · 갱신 실패 까닭 */
      error: r.oauth_error,
      /** 찾은 로그인 서버 (issuer). 아직 로그인을 시작하지 않았으면 null */
      issuer: typeof issuer === 'string' ? issuer : null,
      /** 정해 둔 요청 권한 (추천 커넥터의 scope, 2026-12-13). null이면 서버가 알려 준 권한 전부 */
      scope: r.oauth_scope,
      ...oauthClientOf(r),
    };
  }
}

/**
 * 미리 등록한 클라이언트와 갱신 (2026-11-29, api-connector.view에도 같은 모양: view끼리 가져오지 않는다). client_secret 값은 싣지 않는다.
 * renewable: 갱신 토큰이 있는가. 갱신 토큰 없이 받은 토큰은 다시 볼 때가 끝나는 때와 같다 (OAuthGrant.refreshAt) —
 * false면 접근 토큰이 끝날 때 다시 로그인해야 한다 (로그인 서버마다 갱신 토큰을 주는 매개변수가 다르다: 정의서의 extra_params)
 */
function oauthClientOf(
  r: Pick<
    ExternalToolRow,
    'oauth_client_id' | 'oauth_client_secret' | 'token' | 'token_expires_at' | 'token_refresh_at'
  >,
) {
  const expires = r.token_expires_at?.getTime() ?? null;
  return {
    /** 관리자가 넣은 client_id. 없으면 null (동적 등록) */
    clientId: r.oauth_client_id,
    /** client_secret을 넣었는가 */
    clientSecretSet: r.oauth_client_secret !== null,
    /** 갱신 토큰이 있는가 (토큰이 없거나 끝나는 때를 모르면 null) */
    renewable:
      r.token === null || expires === null
        ? null
        : (r.token_refresh_at?.getTime() ?? null) !== expires,
  };
}

/** 외부 도구 목록 (몇 개뿐이라 한 쪽에 다 보낸다). redirectUri: OAuth 클라이언트를 등록할 때 넣을 돌아올 주소 */
export class ExternalToolListView {
  constructor(
    private readonly tools: readonly ExternalToolView[],
    private readonly redirectUri: string | null,
  ) {}

  toJSON() {
    return { tools: this.tools.map((t) => t.toJSON()), redirectUri: this.redirectUri };
  }
}

/** AI가 제안한 도구 (propose_tool의 답): 이 tool_id로 task_tool_plug를 부른다 (능력 task.tool.plug) */
export class ProposedToolView {
  constructor(private readonly row: Readonly<ExternalToolRow>) {}

  toJSON() {
    return {
      tool_id: this.row.id,
      name: this.row.name,
      version: this.row.version,
      status: this.row.status,
    };
  }
}

/** OAuth 로그인 시작 (C1): 브라우저가 같은 탭으로 열 로그인 서버의 주소 */
export class OAuthStartView {
  constructor(private readonly url: string) {}

  toJSON() {
    return { url: this.url };
  }
}

/**
 * get_settings { kind: connectors } (C4, 2026-11-27): 커넥터마다 켜짐 · 쓸 수 있는지 · 허락한 에이전트.
 * 주소는 출처만 (경로 · 질의에 키가 들어 있을 수 있다), 토큰 · 머리글 값은 싣지 않는다
 */
export class ConnectorSettingView {
  constructor(
    private readonly row: Readonly<ExternalToolRow>,
    private readonly agents: readonly string[],
  ) {}

  toJSON() {
    const r = this.row;
    let origin = '';
    try {
      origin = new URL(r.url).origin;
    } catch {
      origin = '';
    }
    return {
      id: r.id,
      version: r.version,
      name: r.name,
      title: r.title,
      origin,
      status: r.status,
      enabled: r.status === 'active',
      auth: r.auth,
      tools_changed: r.catalog_changed_at !== null,
      last_error: r.last_error ?? r.check_error,
      agents: this.agents,
    };
  }
}

/** get_settings { kind: connectors }: 이름순 */
export class ConnectorSettingsView {
  constructor(private readonly items: readonly ConnectorSettingView[]) {}

  toJSON() {
    return { connectors: this.items.map((i) => i.toJSON()) };
  }
}

/** 추천 커넥터 하나 (C2): 저장소의 목록 한 줄과 이미 더했는지 (같은 이름 · 같은 주소의 커넥터) */
export class ConnectorPresetView {
  constructor(
    private readonly preset: Readonly<{
      key: string;
      title: string;
      url: string;
      auth: string;
      does: string;
      setup?: string;
    }>,
    private readonly added: boolean,
  ) {}

  toJSON() {
    const p = this.preset;
    return {
      key: p.key,
      title: p.title,
      url: p.url,
      auth: p.auth,
      does: p.does,
      setup: p.setup ?? null,
      added: this.added,
    };
  }
}

export class ConnectorPresetListView {
  constructor(private readonly presets: readonly ConnectorPresetView[]) {}

  toJSON() {
    return { presets: this.presets.map((p) => p.toJSON()) };
  }
}
