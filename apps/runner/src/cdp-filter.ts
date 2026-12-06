import type { GateDownloads } from './cdp-downloads';
import { FetchGuard } from './cdp-guard';
import type { HomeContext } from './cdp-home';
import { HeaderScrub } from './cdp-scrub';

type Message = {
  id?: number;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: unknown;
  sessionId?: string;
};
type TargetInfo = {
  targetId?: string;
  type?: string;
  openerId?: string;
  browserContextId?: string;
};

/**
 * 관문 하나(일 하나)가 보여 주는 범위: 허락한 탭과, 그 관문으로 만든 빈 컨텍스트. 연결이 여럿이어도 함께 쓴다.
 * home: 그 일의 컨텍스트 (2026-12-06 B5). 있으면 그 안의 탭은 모두 이 일의 것이고, Playwright에게는 기본 컨텍스트로 보인다
 */
export class GateScope {
  readonly targets: Set<string>;
  readonly contexts = new Set<string>();

  constructor(
    targets: Iterable<string>,
    readonly home: HomeContext | null = null,
  ) {
    this.targets = new Set(targets);
    if (home) this.contexts.add(home.id);
  }

  allows(info: TargetInfo): boolean {
    if (info.targetId && this.targets.has(info.targetId)) return true;
    return !!info.browserContextId && this.contexts.has(info.browserContextId);
  }
}

/** 걸러서 내보낼 것: 위(Chromium)로 보낼 글 · 아래(Playwright)로 보낼 글 */
export class Relay {
  constructor(
    readonly up: string[] = [],
    readonly down: string[] = [],
  ) {}
}

// CDP 관문의 거르기 (CdpGate의 연결 하나, 2026-11-30 브라우저 설계 3번 A단계). 입출력 없이 메시지만 본다.
// Playwright(AI)는 그 일의 탭만 보고 만진다:
//   · 브라우저가 알리는 탭(attachedToTarget · targetCreated · …)과 탭 목록 답(getTargets)은 허락한 탭만 내려 보낸다
//   · 허락 밖 탭에 저절로 붙은 세션은 관문이 풀어 주고(runIfWaitingForDebugger) 뗀다(detachFromTarget): 새 탭이 멈춰 서지 않게
//   · 허락 밖 탭 · 세션으로 가는 명령은 Chromium에 보내지 않고 오류로 답한다
// 허락이 늘어나는 길: 허락한 탭이 연 탭(openerId, window.open · target=_blank · rel=noopener 모두 Chromium이 알린다),
// 이 연결이 만든 탭(createTarget의 답), 이 연결이 만든 빈 컨텍스트의 탭.
// createTarget은 답보다 새 탭의 attachedToTarget이 먼저 온다: 만들기를 기다리는 동안 생긴 새 탭은 잡아 두었다가
// 답에 나온 탭이면 답보다 먼저 내려 보내고(Playwright가 답을 받을 때 그 탭을 이미 알아야 한다), 아니면 풀어 준다.
export class CdpFilter {
  /** 관문이 스스로 보내는 명령의 번호 (Playwright의 번호와 겹치지 않게) */
  private static readonly OWN_FROM = 1_000_000_000;
  /** 언제나 막는 브라우저 명령: 브라우저를 끄거나, 거르지 않는 브라우저 세션을 여는 것 */
  static readonly DENIED: ReadonlySet<string> = new Set([
    'Browser.close',
    'Browser.crash',
    'Browser.crashGpuProcess',
    'Target.attachToBrowserTarget',
    'Target.exposeDevToolsProtocol',
    'Target.setRemoteLocations',
  ]);
  /**
   * 쿠키 · 저장소를 통째로 읽는 명령 (Moida 2 S3, docs/운영.md 8.3): 탭 안 · 브라우저 어느 세션에서도 막는다.
   * 로그인 쿠키는 비밀값이라 AI가 꺼내 가지 못하게 (원칙 8). 페이지 스크립트의 document.cookie는 이걸로 막지 못한다 (D5가 실제 방어)
   */
  static readonly SECRETS: ReadonlySet<string> = new Set([
    'Storage.getCookies',
    'Network.getAllCookies',
    'Network.getCookies',
    'DOMStorage.getDOMStorageItems',
    'IndexedDB.requestData',
    'CacheStorage.requestCachedResponse',
    'Storage.getSharedStorageEntries',
  ]);
  /** targetId를 받는 명령: 허락한 탭에만 */
  private static readonly BY_TARGET: ReadonlySet<string> = new Set([
    'Target.attachToTarget',
    'Target.activateTarget',
    'Target.closeTarget',
    'Target.getTargetInfo',
    'Target.autoAttachRelated',
  ]);
  private ownId = CdpFilter.OWN_FROM;
  /** 내려 보내는 세션 → 그 탭 */
  private readonly sessions = new Map<string, string>();
  /** 답을 기다리는 이 연결의 명령 (번호 → 무엇) */
  private readonly asked = new Map<number, { method: string; targetId?: string }>();
  /** 만들기를 기다리는 동안 잡아 둔 새 탭 (탭 → 받은 글) */
  private readonly held = new Map<string, { raw: string; sessionId: string; waiting: boolean }>();

  constructor(
    private readonly scope: GateScope,
    /** 바깥 가로채기 (사이트 일의 관문, 2026-11-30). 없으면 요청은 거르지 않는다 */
    private readonly guard: FetchGuard | null = null,
    /** 내려받기 (검색 S8 (b)): 자리를 관문이 정하고 이 일의 것만 센다. 없으면 건드리지 않는다 (테스트) */
    private readonly downloads: GateDownloads | null = null,
  ) {}

  /** Playwright가 보낸 글 */
  fromClient(raw: string): Relay {
    const message = JSON.parse(raw) as Message;
    const refuse = (text: string) =>
      new Relay(
        [],
        [
          JSON.stringify({
            id: message.id,
            error: { code: -32000, message: `관문이 막았어요: ${text}` },
            ...(message.sessionId ? { sessionId: message.sessionId } : {}),
          }),
        ],
      );
    if (typeof message.id !== 'number' || typeof message.method !== 'string')
      return refuse('모양이 틀렸어요');
    if (CdpFilter.SECRETS.has(message.method))
      return refuse(`${message.method} (쿠키 · 저장소를 통째로 읽지 않아요)`);
    if (this.guard?.refuses(message.method))
      return refuse(`${message.method} (요청 가로채기는 러너가 해요)`);
    if (message.sessionId !== undefined) {
      if (!this.sessions.has(message.sessionId)) return refuse('이 일의 탭이 아니에요');
      return new Relay([raw]);
    }
    const { method } = message;
    const params = message.params ?? {};
    if (CdpFilter.DENIED.has(method)) return refuse(method);
    const home = this.scope.home;
    if (home?.disposes(message)) return refuse('이 일의 컨텍스트는 러너가 치워요');
    const sent = home ? home.rewrite(raw, message) : raw;
    if (method === 'Browser.setDownloadBehavior' && this.downloads)
      return new Relay([this.downloads.rewrite(JSON.parse(sent) as Message)]);
    const targetId = typeof params.targetId === 'string' ? params.targetId : undefined;
    if (
      CdpFilter.BY_TARGET.has(method) &&
      targetId !== undefined &&
      !this.scope.targets.has(targetId)
    )
      return refuse('이 일의 탭이 아니에요');
    if (method === 'Target.createTarget' || method === 'Target.disposeBrowserContext') {
      const context = (JSON.parse(sent) as Message).params?.browserContextId;
      if (typeof context === 'string' && !this.scope.contexts.has(context))
        return refuse('이 일의 컨텍스트가 아니에요');
    }
    this.asked.set(message.id, { method, targetId });
    return new Relay([sent]);
  }

  /** Chromium이 보낸 글 */
  fromUpstream(raw: string): Relay {
    const message = JSON.parse(raw) as Message;
    if (typeof message.id === 'number') return this.reply(raw, message);
    if (message.sessionId !== undefined) {
      if (!this.sessions.has(message.sessionId)) return new Relay();
      if (this.guard && message.method === 'Fetch.requestPaused')
        return new Relay(this.guard.decide(message.params ?? {}, message.sessionId));
      // 허락한 탭 안에서 붙은 것(iframe · worker)은 그 탭의 일부다
      if (message.method === 'Target.attachedToTarget') {
        const child = message.params?.sessionId;
        const info = message.params?.targetInfo as TargetInfo | undefined;
        if (typeof child === 'string') {
          this.sessions.set(child, info?.targetId ?? '');
          return new Relay(this.guarded(child, info?.type), [raw]);
        }
      }
      if (message.method === 'Target.detachedFromTarget') {
        const child = message.params?.sessionId;
        if (typeof child === 'string') this.sessions.delete(child);
      }
      // 네트워크 사건의 쿠키 · 인증 머리글은 가려서 (DevTools MCP가 보는 요청 목록, Moida 2 S3)
      return new Relay([], [HeaderScrub.wants(message.method) ? HeaderScrub.scrub(raw) : raw]);
    }
    switch (message.method) {
      case 'Target.attachedToTarget':
        return this.attached(raw, message.params ?? {});
      case 'Target.detachedFromTarget': {
        const sessionId = String(message.params?.sessionId ?? '');
        if (!this.sessions.delete(sessionId)) return new Relay();
        return new Relay([], [raw]);
      }
      case 'Target.targetCreated':
      case 'Target.targetInfoChanged':
      case 'Target.targetCrashed':
      case 'Target.targetDestroyed': {
        const info = (message.params?.targetInfo ?? message.params ?? {}) as TargetInfo;
        return this.scope.allows(info) ? new Relay([], [raw]) : new Relay();
      }
      default: {
        const forward = this.downloads?.saw(message, this.scope.targets) ?? null;
        return forward === false ? new Relay() : new Relay([], [raw]);
      }
    }
  }

  /** 연결이 열린 때 먼저 보낼 글: 내려받기 자리 (가로채기는 탭이 붙을 때 건다) */
  opened(): string[] {
    return this.downloads
      ? [this.downloads.opening(this.ownId++, this.scope.home?.id ?? null)]
      : [];
  }

  /** 잡아 둔 새 탭을 다 풀어 준다 (만들기의 답이 끝났거나 연결이 끝날 때) */
  releaseHeld(): Relay {
    const relay = new Relay();
    for (const [, held] of this.held) this.let(held.sessionId, held.waiting, relay);
    this.held.clear();
    return relay;
  }

  private reply(raw: string, message: Message): Relay {
    if ((message.id as number) >= CdpFilter.OWN_FROM) return new Relay();
    const asked = this.asked.get(message.id as number);
    this.asked.delete(message.id as number);
    if (!asked || message.error) return this.afterCreate(asked, new Relay([], [raw]));
    const result = message.result ?? {};
    if (
      asked.method === 'Target.createBrowserContext' &&
      typeof result.browserContextId === 'string'
    )
      this.scope.contexts.add(result.browserContextId);
    if (asked.method === 'Target.attachToTarget' && typeof result.sessionId === 'string') {
      this.sessions.set(result.sessionId, asked.targetId ?? '');
      return new Relay(this.guarded(result.sessionId), [raw]);
    }
    if (asked.method === 'Target.getTargets' && Array.isArray(result.targetInfos)) {
      const infos = (result.targetInfos as TargetInfo[]).filter((t) => this.scope.allows(t));
      return new Relay(
        [],
        [JSON.stringify({ ...message, result: { ...result, targetInfos: infos } })],
      );
    }
    if (asked.method === 'Target.createTarget' && typeof result.targetId === 'string') {
      this.scope.targets.add(result.targetId);
      const relay = new Relay();
      const held = this.held.get(result.targetId);
      if (held) {
        this.held.delete(result.targetId);
        this.sessions.set(held.sessionId, result.targetId);
        relay.up.push(...this.guarded(held.sessionId));
        relay.down.push(held.raw);
      }
      relay.down.push(raw);
      return this.afterCreate(asked, relay);
    }
    return new Relay([], [raw]);
  }

  /** 만들기를 더 기다리지 않으면 잡아 둔 새 탭을 풀어 준다 */
  private afterCreate(asked: { method: string } | undefined, relay: Relay): Relay {
    if (asked?.method !== 'Target.createTarget' || this.creating()) return relay;
    const freed = this.releaseHeld();
    relay.up.push(...freed.up);
    return relay;
  }

  private creating(): boolean {
    for (const asked of this.asked.values())
      if (asked.method === 'Target.createTarget') return true;
    return false;
  }

  /** 브라우저 단위로 붙은 탭: 허락 안이면 내려 보내고, 만들기를 기다리는 중이면 잡아 두고, 아니면 풀어 주고 뗀다 */
  private attached(raw: string, params: Record<string, unknown>): Relay {
    const info = (params.targetInfo ?? {}) as TargetInfo;
    const sessionId = String(params.sessionId ?? '');
    const waiting = params.waitingForDebugger === true;
    const opened = info.openerId !== undefined && this.scope.targets.has(info.openerId);
    if (info.targetId && (this.scope.allows(info) || (opened && info.type === 'page'))) {
      this.scope.targets.add(info.targetId);
      this.sessions.set(sessionId, info.targetId);
      return new Relay(this.guarded(sessionId, info.type), [raw]);
    }
    if (info.type === 'page' && info.targetId && this.creating()) {
      this.held.set(info.targetId, { raw, sessionId, waiting });
      return new Relay();
    }
    const relay = new Relay();
    this.let(sessionId, waiting, relay);
    return relay;
  }

  /** 새로 내려 보내는 세션에 가로채기를 건다 (위로 보낼 글, 가로채기가 없으면 없음) */
  private guarded(sessionId: string, type = 'page'): string[] {
    return this.guard?.enable(sessionId, type) ?? [];
  }

  /** 관문이 붙은 세션을 풀어 주고(멈춰 기다리면) 뗀다. 답은 관문이 삼킨다 */
  private let(sessionId: string, waiting: boolean, relay: Relay): void {
    if (waiting)
      relay.up.push(
        JSON.stringify({ id: this.ownId++, method: 'Runtime.runIfWaitingForDebugger', sessionId }),
      );
    relay.up.push(
      JSON.stringify({
        id: this.ownId++,
        method: 'Target.detachFromTarget',
        params: { sessionId },
      }),
    );
  }
}

// 탭 단위 연결(/devtools/page/<id>, 허락한 탭만): 그 탭 하나와만 이야기하므로 거를 탭은 없다.
// 다만 탭 세션에서도 쓸 수 있는 브라우저 · 탭 다루기 명령은 막는다 (다른 탭을 만들거나 붙거나 브라우저를 끄지 못하게).
// 가로채기가 있으면 연결이 열리자마자 그 탭에 걸고, 탭 안에서 붙은 iframe · worker에도 건다
export class PageFilter {
  private static readonly TARGET_ALLOWED: ReadonlySet<string> = new Set([
    'Target.setAutoAttach',
    'Target.detachFromTarget',
  ]);

  constructor(private readonly guard: FetchGuard | null = null) {}

  opened(): string[] {
    return this.guard?.enable('') ?? [];
  }

  fromClient(raw: string): Relay {
    const message = JSON.parse(raw) as Message;
    const method = String(message.method ?? '');
    const blocked =
      method.startsWith('Browser.') ||
      !!this.guard?.refuses(method) ||
      (method.startsWith('Target.') && !PageFilter.TARGET_ALLOWED.has(method));
    if (!blocked) return new Relay([raw]);
    return new Relay(
      [],
      [
        JSON.stringify({
          id: message.id,
          error: { code: -32000, message: `관문이 막았어요: ${method}` },
        }),
      ],
    );
  }

  fromUpstream(raw: string): Relay {
    if (this.guard === null) return new Relay([], [raw]);
    const message = JSON.parse(raw) as Message;
    if (typeof message.id === 'number' && message.id >= FetchGuard.ID_FROM) return new Relay();
    if (message.method === 'Fetch.requestPaused')
      return new Relay(this.guard.decide(message.params ?? {}, message.sessionId ?? ''));
    const child = message.params?.sessionId;
    if (message.method === 'Target.attachedToTarget' && typeof child === 'string') {
      const type = (message.params?.targetInfo as TargetInfo | undefined)?.type;
      return new Relay(this.guard.enable(child, type), [raw]);
    }
    return new Relay([], [raw]);
  }

  releaseHeld(): Relay {
    return new Relay();
  }
}
