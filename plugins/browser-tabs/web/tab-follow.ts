// 새 탭 따라가기의 긴 물음 쪽 (2026-11-29 "탭이 넘어가는데 그 탭을 몰라서"). 흘려받기(SSE)는 서버(screen-stream.ts)가
// 같은 규칙으로 옮기고, 긴 물음은 물음마다 따로라 콘솔이 앞의 목록과 견준다:
// 처음 목록 뒤에 새로 생긴 탭 가운데 가장 최근 것(목록의 앞)으로. 아직 빈 탭(about:blank)은 주소가 생길 때까지 기다리고,
// 사람이 탭을 고른 직후(PICK_MS)에 생긴 탭은 본 것으로만 둔다. 승인 카드(로그인 탭에 묶임)는 쓰지 않는다.

type ListedTab = { id: string; url: string };

const BLANK = new Set(['', 'about:blank']);

export class TabFollow {
  /** 사람이 탭을 고른 뒤 새 탭을 따라가지 않는 동안 (서버 ScreenStream.PICK_MS와 같다) */
  static readonly PICK_MS = 2_000;
  private known: Set<string> | null = null;
  private pickedAt = Number.NEGATIVE_INFINITY;

  /** 사람이 탭을 골랐다 */
  picked(now: number): void {
    this.pickedAt = now;
  }

  /** 받은 탭 목록에서 옮길 새 탭. 없으면 null */
  next(tabs: readonly ListedTab[], now: number): string | null {
    const fresh = tabs.filter((t) => !this.known?.has(t.id) && !BLANK.has(t.url));
    const first = this.known === null;
    this.known ??= new Set();
    for (const t of fresh) this.known.add(t.id);
    if (first || fresh.length === 0 || now - this.pickedAt < TabFollow.PICK_MS) return null;
    return fresh[0]?.id ?? null;
  }
}
