import type { TalkLine } from './hub-talk';
import { photoLine } from './talk-more';

/**
 * 일하는 중에 보낸 말의 상태 (이어서 말하기, docs/허브.md 5g-2장)
 *   now    도는 AI가 지금 단계를 끝내면 읽는다
 *   start  아직 시작하지 않아 처음부터 함께 읽는다
 *   read   읽었다
 *   apart  하던 일과 따로 답한다 (읽기 전에 끝났거나, 도중에 듣지 못하는 AI)
 *   swap   하던 일을 멈추고 이 말로 바꿨다
 */
export type SayState = 'now' | 'start' | 'read' | 'apart' | 'swap';

/** agent_updates의 소식 하나 */
export interface TalkNews {
  readonly n: number;
  readonly chat_id: string;
  readonly kind: string;
  readonly text: string;
  readonly created_at: string;
  /** appended · heard. 옛 서버에는 칸이 없다 */
  readonly say?: { readonly hear: string; readonly says: readonly number[] } | null;
  /** 그 말에 붙인 사진 수 */
  readonly photos?: number;
}

/** 대화의 줄에 말의 상태를 싣는다. 따로 답할 말이 남았으면(owed) 회차가 끝나도 소식을 더 기다린다 */
export class TalkSays {
  /** 소식 없이 이만큼 기다렸으면 그 답은 오지 않는 것으로 본다 (한 번이 25초) */
  private static readonly QUIET_MAX = 24;
  private readonly left = new Set<number>();
  private quiet = 0;

  get owed(): boolean {
    return this.left.size > 0;
  }

  /** 소식 하나를 읽고 바뀐 줄들을 준다. 말과 상관없는 소식이면 그대로 */
  read(lines: readonly TalkLine[], news: TalkNews): readonly TalkLine[] {
    if (news.kind === 'appended') return TalkSays.said(lines, news);
    if (news.kind === 'heard') {
      const says = news.say?.says ?? [];
      const read = news.say?.hear === 'read';
      if (!read) for (const n of says) this.left.add(n);
      return TalkSays.turn(lines, read ? 'read' : 'apart', (l) => says.includes(l.n ?? -1));
    }
    if (news.kind === 'reply' || news.kind === 'failed') {
      const [first] = this.left;
      if (first !== undefined) this.left.delete(first);
    }
    return lines;
  }

  /** 받은 소식의 수. 오래 조용하면 더 기다리지 않는다 */
  waited(count: number): void {
    this.quiet = count > 0 ? 0 : this.quiet + 1;
    if (this.quiet >= TalkSays.QUIET_MAX) this.left.clear();
  }

  /** 회차가 끝났거나 멈추고 바꿨다: 아직 기다리던 말은 지시문이나 다음 회차의 기록에 실렸다 */
  static over(lines: readonly TalkLine[]): readonly TalkLine[] {
    return TalkSays.turn(lines, 'read', (l) => l.say === 'now' || l.say === 'start');
  }

  /** 이 앱에서 보낸 말이면 그 줄에, 다른 화면에서 보낸 말이면 새 줄로 */
  private static said(lines: readonly TalkLine[], news: TalkNews): readonly TalkLine[] {
    const say = TalkSays.stateOf(news);
    const mine = lines.findIndex(
      (l) => l.kind === 'me' && l.n === undefined && l.text.trim() === news.text,
    );
    const more = {
      n: news.n,
      ...(say ? { say } : {}),
      ...photoLine(news.photos),
    };
    if (mine < 0) return [...lines, { kind: 'me', text: news.text, at: news.created_at, ...more }];
    return lines.map((l, i) => (i === mine ? { ...l, ...more } : l));
  }

  private static stateOf({ say }: TalkNews): SayState | null {
    if (say === undefined) return null;
    if (say === null) return 'apart';
    return say.hear === 'start' ? 'start' : 'now';
  }

  private static turn(
    lines: readonly TalkLine[],
    say: SayState,
    when: (line: TalkLine) => boolean,
  ): readonly TalkLine[] {
    return lines.map((l) => (when(l) ? { ...l, say } : l));
  }
}
