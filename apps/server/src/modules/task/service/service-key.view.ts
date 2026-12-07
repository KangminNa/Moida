import type { ServiceKeyRow } from '../task.tables';

// 바깥 연결 키의 응답 모양 (docs/바깥연결.md, 2026-12-07). 해시는 싣지 않는다. 키 원문 · 웹훅 비밀은 만든 응답(ServiceKeyMadeView)에만

/** 키 하나 (관리자) */
export class ServiceKeyView {
  constructor(private readonly row: Readonly<ServiceKeyRow>) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      projectId: r.project_id,
      label: r.label,
      webhookUrl: r.webhook_url,
      budgetMicros: r.budget_micros,
      concurrency: r.concurrency,
      queueMax: r.queue_max,
      lastUsedAt: r.last_used_at?.toISOString() ?? null,
      revokedAt: r.revoked_at?.toISOString() ?? null,
      createdAt: r.created_at.toISOString(),
      version: r.version,
    };
  }
}

/** 키의 큐와 이번 달 쓴 돈 (관리자 목록의 한 줄) */
export interface ServiceKeyLoad {
  readonly running: number;
  readonly waiting: number;
  readonly oldestWaitAt: Date | null;
  readonly spentMicros: number;
}

/** 프로젝트의 살아 있는 키들과 그 큐 */
export class ServiceKeyListView {
  constructor(
    private readonly items: readonly { key: ServiceKeyView; load: ServiceKeyLoad }[],
    private readonly endpoint: string | null,
  ) {}

  toJSON() {
    return {
      endpoint: this.endpoint,
      items: this.items.map(({ key, load }) => ({
        ...key.toJSON(),
        running: load.running,
        waiting: load.waiting,
        oldestWaitAt: load.oldestWaitAt?.toISOString() ?? null,
        spentMicros: load.spentMicros,
      })),
    };
  }
}

/**
 * 만든 키: 원문(token) · 요청 서명 비밀(requestSecret) · 웹훅 서명 비밀(webhookSecret, 웹훅 주소가 있을 때)은 이 응답에 한 번.
 * 같은 requestId로 다시 보낸 요청에는 모두 null (비밀은 서명 비밀 보기로 다시 본다). endpoint는 바깥 서비스가 부를 주소 (사이트 주소를 모르면 null)
 */
export class ServiceKeyMadeView {
  constructor(
    private readonly key: ServiceKeyView,
    private readonly token: string | null,
    private readonly requestSecret: string | null,
    private readonly webhookSecret: string | null,
    private readonly endpoint: string | null,
  ) {}

  toJSON() {
    return {
      key: this.key.toJSON(),
      token: this.token,
      requestSecret: this.requestSecret,
      webhookSecret: this.webhookSecret,
      endpoint: this.endpoint,
    };
  }
}

/** 서명 비밀을 다시 본다 (관리자, 서버 키가 바뀌면 바뀐다). 웹훅 비밀은 웹훅 주소가 있을 때만 */
export class ServiceKeySecretsView {
  constructor(
    private readonly requestSecret: string,
    private readonly webhookSecret: string | null,
  ) {}

  toJSON() {
    return { requestSecret: this.requestSecret, webhookSecret: this.webhookSecret };
  }
}
