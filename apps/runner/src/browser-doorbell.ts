import type { Json } from './json';

/** 탭 읽기 말고 꺼낼 일의 종류 (browser_tab_pending의 waiting 칸 이름) */
export type DeskKind = 'clicks' | 'logins' | 'runs';

/** 서버가 알려 준 꺼낼 일. null이면 옛 서버라 모른다 */
export type DeskWaiting = Readonly<Record<DeskKind, boolean>> | null;

// 러너의 브라우저 고리들이 서버를 따로따로 자주 묻지 않게 (2026-11-28 정리 B14). 자주 묻는 것은 탭 읽기(TabReader)의
// browser_tab_pending 하나이고, 그 답의 waiting으로 결재된 클릭 · 로그인 카드 · 사이트 도구 실행의 고리를 깨운다.
// 깨우지 않아도 SWEEP_MS마다 한 번은 직접 묻는다: 누르는 중에 멈춘 클릭 · 오래 돈 실행을 서버가 정리하는 일은 그 꺼내기에서
// 일어나고, 탭 읽기가 쉬는 동안(브라우저를 기다림)에도 일이 멈추지 않게. 옛 서버(waiting 없음)면 물을 때마다 모두 깨운다
export class BrowserDoorbell {
  static readonly KINDS: readonly DeskKind[] = ['clicks', 'logins', 'runs'];
  /** 깨우지 않아도 직접 묻는 간격 */
  static readonly SWEEP_MS = 60_000;
  private readonly rung = new Set<DeskKind>();
  private readonly waiters = new Map<DeskKind, () => void>();

  constructor(private readonly sweepMs = BrowserDoorbell.SWEEP_MS) {}

  /** browser_tab_pending 답의 waiting 칸. 칸이 없으면(옛 서버) null */
  static waitingOf(waiting: Json): DeskWaiting {
    if (waiting.keys().length === 0) return null;
    return {
      clicks: waiting.flag('clicks'),
      logins: waiting.flag('logins'),
      runs: waiting.flag('runs'),
    };
  }

  /** 서버의 답으로 꺼낼 것이 있는 고리를 깨운다. 기다리는 중이 아니면 다음 기다림이 바로 끝나게 적어 둔다 */
  ring(waiting: DeskWaiting): void {
    for (const kind of BrowserDoorbell.KINDS) {
      if (waiting !== null && !waiting[kind]) continue;
      const waiter = this.waiters.get(kind);
      if (waiter) waiter();
      else this.rung.add(kind);
    }
  }

  /** 깨울 때까지(또는 sweepMs · stop까지) 기다린다 */
  wait(kind: DeskKind, stop: AbortSignal): Promise<void> {
    if (this.rung.delete(kind) || stop.aborted) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        stop.removeEventListener('abort', done);
        this.waiters.delete(kind);
        resolve();
      };
      const timer = setTimeout(done, this.sweepMs);
      stop.addEventListener('abort', done, { once: true });
      this.waiters.set(kind, done);
    });
  }
}
