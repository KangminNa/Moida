import { OriginRule } from './origin-rule';

// 서버 브라우저의 로그인된 프로필(기본 컨텍스트)을 쓰는 자리 (2차 3단계 2026-11-14, 사이트 단위 2026-11-30).
// 사이트 일(AI가 사이트에서 채우기) · 결재된 클릭 · 파일 올리기 · 로그인 카드 · 사이트 도구는 자리를 잡고 한다.
//   같은 사이트(등록 도메인, naver.com처럼 로그인을 함께 쓰는 곳)는 차례로: 한 사이트의 로그인 · 화면을 둘이 함께 움직이면
//     누르는 동안 다른 일이 그 페이지를 옮기거나 로그인 상태를 바꾼다.
//   다른 사이트는 함께: 일마다 관문(CdpGate)이 자기 탭만 보이게 해 탭이 섞이지 않는다. 전체 동시 수는 limit
//     (browser-tabs 설정 siteConcurrency, browser_tab_pending의 site_limit). 관문이 없는 러너(브라우저 호스트 없음)는 1.
// 둘러보기는 일마다 새 빈 컨텍스트라 자리를 쓰지 않고 여럿이 함께 돈다. 먼저 기다린 쪽이 먼저 받는다 (막힌 사이트는 건너뛴다).
// 사람이 쓰는 중(humanBusy): 콘솔 화면을 최근에 조작한 사이트. 그 사이트의 자동 사이트 일은 자리를 잡기 전에 기다린다 (SiteTurn)
export class BrowserSlot {
  /** 사이트를 모르는 자리 (그것끼리 차례로) */
  static readonly ANY = '*';
  private readonly held = new Map<string, number>();
  private readonly queue: { key: string; grant: () => void }[] = [];
  private busy = new Set<string>();

  constructor(
    private limit = 3,
    /** 관문 없이 프로필 하나를 함께 쓰는 러너면 false: 늘 하나씩 */
    private readonly gated = true,
  ) {}

  /** 서버가 알린 정책 (browser_tab_pending): 전체 동시 수 · 사람이 쓰는 중인 사이트 */
  apply(policy: { siteLimit: number | null; humanBusy: readonly string[] }): void {
    if (policy.siteLimit !== null) this.limit = Math.min(Math.max(policy.siteLimit, 1), 6);
    this.busy = new Set(policy.humanBusy);
    this.pump();
  }

  /** 함께 잡을 수 있는 자리 수 */
  get size(): number {
    return this.gated ? this.limit : 1;
  }

  /** 잡힌 자리 수 */
  get taken(): number {
    let n = 0;
    for (const c of this.held.values()) n += c;
    return n;
  }

  /** 사람이 그 사이트를 쓰는 중인가 */
  humanUses(key: string): boolean {
    return this.busy.has(key);
  }

  /** 주소의 자리 이름 (등록 도메인). 모르면 ANY */
  static keyOf(url: string | null | undefined): string {
    if (!url || !URL.canParse(url)) return BrowserSlot.ANY;
    const host = new URL(url).hostname;
    return (host && OriginRule.registrable(host).domain) || BrowserSlot.ANY;
  }

  /** 그 사이트의 자리가 날 때까지 기다렸다 잡는다. 놓는 함수를 돌려준다 (두 번 불러도 한 번). 기다리다 stop이 오면 null */
  async take(stop: AbortSignal, key: string = BrowserSlot.ANY): Promise<(() => void) | null> {
    if (stop.aborted) return null;
    const entry = { key, grant: () => {} };
    const granted = new Promise<boolean>((done) => {
      entry.grant = () => done(true);
      stop.addEventListener('abort', () => done(false), { once: true });
    });
    this.queue.push(entry);
    this.pump();
    const got = await granted;
    if (!got) {
      const at = this.queue.indexOf(entry);
      if (at >= 0) this.queue.splice(at, 1);
      else this.release(key); // 잡힌 뒤에 멈췄다: 바로 놓는다
      return null;
    }
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      this.release(key);
    };
  }

  private release(key: string): void {
    const n = (this.held.get(key) ?? 1) - 1;
    if (n <= 0) this.held.delete(key);
    else this.held.set(key, n);
    this.pump();
  }

  /** 줄에서 지금 잡을 수 있는 것을 앞에서부터 앉힌다 */
  private pump(): void {
    for (let i = 0; i < this.queue.length && this.taken < this.size; ) {
      const entry = this.queue[i];
      if (!entry || this.held.has(entry.key)) {
        i++;
        continue;
      }
      this.queue.splice(i, 1);
      this.held.set(entry.key, 1);
      entry.grant();
    }
  }
}
