import { CdpFilter, type Message, Relay, type TargetInfo } from './cdp-filter';
import { FetchGuard } from './cdp-guard';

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
      CdpFilter.SECRETS.has(method) ||
      CdpFilter.FILES.has(method) ||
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
