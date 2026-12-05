// 앞 탭 따라가기의 긴 물음 쪽 (2026-12-05 "탭이 잘 안따라가네", 브라우저가 중심 B1). 흘려받기(SSE)는 서버(screen-stream.ts)가
// 같은 규칙으로 옮기고, 긴 물음은 물음마다 따로라 콘솔이 앞의 목록과 견준다:
// 목록의 맨 앞(Chrome에서 마지막으로 앞에 온 탭)이 바뀌면 그 탭으로. 처음 목록에서는 옮기지 않고,
// 아직 빈 탭(about:blank)은 주소가 생길 때까지 기다린다. 콘솔에서 탭을 고르면 그 탭을 앞으로 올리므로(activate) 튕기지 않는다.
// 승인 카드(로그인 탭에 묶임)는 쓰지 않는다.

type ListedTab = { id: string; url: string };

const BLANK = new Set(['', 'about:blank']);

export class TabFollow {
  /** 마지막으로 본 앞 탭. undefined면 아직 목록을 보지 않았다 */
  private front: string | undefined = undefined;

  /** 받은 탭 목록에서 옮길 앞 탭. 앞 탭이 그대로거나 처음 목록이면 null */
  next(tabs: readonly ListedTab[]): string | null {
    const first = tabs[0];
    if (!first || BLANK.has(first.url)) return null;
    const before = this.front;
    this.front = first.id;
    if (before === undefined || before === first.id) return null;
    return first.id;
  }
}
