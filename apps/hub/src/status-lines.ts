import type { HubStatus } from './hub-status';
import type { GrantWait } from './permits';

// 연결 상태를 앱 화면의 메시지로 (AppBridge): 머리(status) · 권한(grants),
// 그리고 웹에서 새 권한을 줬을 때 한 번만 창을 띄우게 (5z-4)

export class StatusLines {
  /** 이미 창을 띄워 알린 새 권한 */
  private seen: ReadonlySet<string> = new Set();

  static of(s: HubStatus, web: string | null) {
    const on = (hand: string) => s.grants.some((g) => g.hand === hand && !g.localOff);
    const { name, connected, paused, refused, hubId, grants, waits, shares, asks } = s;
    const hands = s.hands.map((hand) => ({ hand, on: on(hand) }));
    return [
      { type: 'status', name, connected, paused, refused, hubId, web, hands },
      { type: 'grants', grants, waits, shares, asks },
    ];
  }

  /** 처음 보는 권한이 있나 */
  fresh(waits: readonly GrantWait[]): boolean {
    const fresh = waits.some((g) => !this.seen.has(g.id));
    this.seen = new Set(waits.map((g) => g.id));
    return fresh;
  }
}
