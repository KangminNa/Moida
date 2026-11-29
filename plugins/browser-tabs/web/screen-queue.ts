// 서버 브라우저에 보낼 동작의 줄 (Screen.tsx가 쓴다): 차례대로 하나씩 보내 빠르게 쳐도 순서가 섞이지 않는다.
// 앞의 것을 보내는 동안 쌓인 것은 합친다 (2026-11-29 반응 속도): 마우스 움직임 · 올리기는 마지막 자리만,
// 글자는 이어 붙여 한 번에(2,000자까지), 스크롤은 더해서. 느린 연결에서 움직임이 줄줄이 밀려 늦게 따라오지 않게.
// 입력한 글자는 보내면 이 줄에서 사라진다 (어디에도 남기지 않는다).

export type ScreenBody = Record<string, unknown>;
type Item = { body: ScreenBody } | { run: () => Promise<void> };

/** 글자 한 번의 한도 (서버 ScreenControl.TEXT_MAX) · 스크롤 한 번의 한도 (서버 SPAN) */
const TEXT_MAX = 2_000;
const SCROLL_MAX = 20_000;

export class ScreenQueue {
  private readonly items: Item[] = [];
  private busy = false;
  private readonly post: (body: ScreenBody) => Promise<void>;

  // 매개변수 속성을 쓰지 않는다: 웹 테스트는 node가 타입만 지우고 돌린다
  constructor(post: (body: ScreenBody) => Promise<void>) {
    this.post = post;
  }

  /** 동작 하나를 줄에 넣는다. 아직 보내지 않은 같은 종류와 합칠 수 있으면 합친다 */
  send(body: ScreenBody): void {
    const last = this.items.at(-1);
    const merged = last && 'body' in last ? ScreenQueue.merge(last.body, body) : null;
    if (merged && last && 'body' in last) last.body = merged;
    else this.items.push({ body });
    void this.pump();
  }

  /** 앞의 동작이 다 간 뒤에 할 일 (새 탭 열기 · 탭 닫은 뒤 옮기기) */
  after(run: () => Promise<void>): void {
    this.items.push({ run });
    void this.pump();
  }

  /** 합친 동작. 합칠 수 없으면 null */
  private static merge(before: ScreenBody, next: ScreenBody): ScreenBody | null {
    if (before.type !== next.type) return null;
    if (next.type === 'move' || next.type === 'hover') return next;
    if (next.type === 'text') {
      const text = `${String(before.text)}${String(next.text)}`;
      return text.length <= TEXT_MAX ? { type: 'text', text } : null;
    }
    if (next.type === 'scroll') {
      const dy = Number(before.dy) + Number(next.dy);
      return Math.abs(dy) <= SCROLL_MAX ? { ...next, dy } : null;
    }
    return null;
  }

  private async pump(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      for (let item = this.items.shift(); item; item = this.items.shift())
        // 하나가 실패해도 뒤의 것은 보낸다 (오류는 보내는 쪽이 화면에 알린다)
        await ('body' in item ? this.post(item.body) : item.run()).catch(() => undefined);
    } finally {
      this.busy = false;
    }
  }
}
