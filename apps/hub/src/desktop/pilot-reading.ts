import type { PilotAnswer } from './pilot-answer';
import { sameWords } from './same-words';

// 화면을 보며 읽은 것과 보낸 것 (V4 · V5a 2026-12-24, docs/허브.md 5z · 5z-1장). 모델이 읽은 글과 대화 상대를 끝 결과에 글로 싣는다:
// 그림만 돌려주면 Moda가 그 대화로 지난 세션을 찾을 수 없다. 서버의 기록에는 상대의 이름만 남고 글은 가지 않는다 (hub-runs.ts).
// 줄인 사진에서는 작은 글자를 잘못 읽으므로 크게 보고 읽었는지, 보낸 글이 대화창에 떴는지를 끝내기 전에 한 번씩 챙긴다

interface Sent {
  readonly to: string;
  /** 앱이 친 글. 모델의 말이 아니다 */
  readonly text: string;
  seen: boolean;
  /** 보낸 뒤 크게 봤다 · 모델이 떴는지 답했다 · 화면이 바뀌지 않았다 */
  near: boolean;
  told: boolean;
  still: boolean;
}

const READ_CLOSE =
  '읽은 글을 줄인 사진에서 옮겼습니다. 대화 부분을 zoom으로 크게 본 뒤 read를 다시 적고 끝내세요.';
const SENT_CLOSE =
  '보낸 글이 대화창에 떴는지 아직 모릅니다. 대화창 아래쪽을 zoom으로 크게 본 뒤 내 마지막 말풍선의 글을 sent에 그대로 적고 끝내세요. 없으면 sent를 ""로 둡니다. 다시 보내지 않습니다.';

export class PilotReading {
  private who = '';
  private text = '';
  /** 읽기 전에 크게 봤나 */
  private near = false;
  private rough = false;
  /** 마지막으로 보낸 것. 할 일 하나에 받는 사람은 하나다 */
  private last: Sent | null = null;
  private readonly asked = new Set<string>();

  /** 모델이 차례마다 낸 read · sent. 더 읽었으면 마지막 것이 앞의 것까지 담는다 (prompts-hub-pilot.md) */
  add(plan: PilotAnswer | null): void {
    if (plan?.read) {
      this.who = plan.read.with || this.who;
      if (plan.read.text) {
        this.text = plan.read.text;
        this.rough = !this.near;
      }
    }
    const { last } = this;
    if (!last?.near || typeof plan?.sent !== 'string') return;
    last.told = true;
    last.seen ||= !last.still && sameWords(last.text, plan.sent);
  }

  /** 크게 본 사진을 모델에게 준다 */
  closer(): void {
    this.near = true;
    if (this.last) this.last.near = true;
  }

  /** 보내기를 했다: 읽은 것이 없어도 상대는 남긴다 */
  sent(to: string, text: string): void {
    this.who = to || this.who;
    this.last = { to, text, seen: false, near: false, told: false, still: false };
  }

  /** 보낸 것과, 그 글이 대화창에 뜬 것을 봤는지 */
  get delivered(): { readonly to: string; readonly text: string; readonly seen: boolean } | null {
    return this.last;
  }

  /** 보냈는데 화면이 그대로다: 앞에 있던 같은 글을 보낸 글로 보지 않는다 */
  still(): void {
    if (this.last) this.last.still = true;
  }

  /** 끝내기 전에 할 말. 같은 것은 한 번만 시킨다 */
  owes(): string | null {
    const { last } = this;
    const what =
      last && !last.told && !last.still ? SENT_CLOSE : this.text && this.rough ? READ_CLOSE : null;
    if (what === null || this.asked.has(what)) return null;
    this.asked.add(what);
    return what;
  }

  view(): Record<string, unknown> {
    return {
      ...(this.who ? { with: this.who } : {}),
      ...(this.text ? { read: this.text } : {}),
      ...(this.text && this.rough ? { rough: true } : {}),
      ...(this.last
        ? { sent: { to: this.last.to, state: this.last.seen ? 'seen' : 'unseen' } }
        : {}),
    };
  }
}
