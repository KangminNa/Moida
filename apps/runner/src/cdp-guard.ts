import { OriginRule } from './origin-rule';

// 관문의 바깥 가로채기 (2026-11-30). 사이트 일의 관문은 모든 연결(Playwright MCP · 탭 단위 연결 · 작업 칸이 빌린 연결)에 건다
// (2026-12-03 D7: browser_run을 지우고 사이트 일은 늘 이 관문으로).
// 허락한 탭(과 그 탭 안의 iframe · worker)에 붙는 순간, 그 세션에 관문이 스스로 Fetch.enable을 보내 모든 요청을 가로채고
// 허용 출처 밖의 http(s) 요청은 내보내지 않고 막는다 (Fetch.failRequest BlockedByClient, 확인 로드 OriginProbe와 같은 규칙).
// 새 탭은 붙을 때 디버거를 기다리며 멈춰 있어서 Playwright가 풀기(runIfWaitingForDebugger) 전에 가로채기가 먼저 걸린다
// (같은 연결이라 순서가 지켜진다). 가로채기는 AI 코드 밖(러너의 관문)에서 걸고 · 판단하고, AI 쪽에서 오는 Fetch 명령은 막는다:
// 코드가 가로채기를 끄거나 바꾸지 못한다. requestPaused는 아래(Playwright)로 내려 보내지 않는다.
export class FetchGuard {
  /** 관문이 스스로 보내는 명령의 번호 (CdpFilter.OWN_FROM보다 크다: 답은 필터가 삼킨다) */
  static readonly ID_FROM = 2_000_000_000;
  /** AI 쪽에서 오면 막는 명령 */
  private static readonly REFUSED = /^Fetch\.|^Network\.setRequestInterception$/;
  /** 가로채기를 거는 대상 (서비스 워커 · 공유 워커는 이 탭의 연결로 붙지 않는다) */
  private static readonly TYPES: ReadonlySet<string> = new Set(['page', 'iframe', 'worker']);
  private ownId = FetchGuard.ID_FROM;
  /** 막은 출처와 횟수 (시험 · 기록용) */
  readonly blocked = new Map<string, number>();

  constructor(private readonly origins: readonly string[]) {}

  /** AI 쪽 명령을 막는가 */
  refuses(method: string): boolean {
    return FetchGuard.REFUSED.test(method);
  }

  /** 세션 하나에 가로채기를 건다 (위로 보낼 글). 세션이 비면 탭 단위 연결 자체에 */
  enable(sessionId: string, type = 'page'): string[] {
    if (!FetchGuard.TYPES.has(type)) return [];
    return [this.command('Fetch.enable', { patterns: [{ urlPattern: '*' }] }, sessionId)];
  }

  /** 가로챈 요청 하나의 판단: 허용 출처 밖의 http(s)면 막고, 아니면 보낸다 (위로 보낼 글) */
  decide(params: Record<string, unknown>, sessionId: string): string[] {
    const requestId = String(params.requestId ?? '');
    const url = String((params.request as { url?: unknown } | undefined)?.url ?? '');
    const target = URL.canParse(url) ? new URL(url) : null;
    const web = target?.protocol === 'https:' || target?.protocol === 'http:';
    const outside = target !== null && web && !OriginRule.allows(this.origins, target.origin);
    if (outside && target)
      this.blocked.set(target.origin, (this.blocked.get(target.origin) ?? 0) + 1);
    return outside
      ? [
          this.command(
            'Fetch.failRequest',
            { requestId, errorReason: 'BlockedByClient' },
            sessionId,
          ),
        ]
      : [this.command('Fetch.continueRequest', { requestId }, sessionId)];
  }

  private command(method: string, params: object, sessionId: string): string {
    const id = this.ownId++;
    return JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params });
  }
}
