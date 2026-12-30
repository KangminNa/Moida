import { PlanNotes } from '@moida/transcript';
import { type NoteTurn, SessionNotePolicy } from './session-note.policy';
import type { NoteItem } from './session-note.query';

/** 빠른 모델에게 줄 글: 있던 결론과 새 회차 (틀 session-notes, prompts-notes.md) */
// biome-ignore lint/complexity/noStaticOnlyClass: 글의 모양 한 곳
export class SessionNoteAskPolicy {
  private static readonly SAY = 500;
  private static readonly ROOM = 24_000;

  /** 자리에 들어간 마지막 회차까지. 남은 회차는 다음에 이어 읽는다. 새 회차가 없으면 null */
  static of(
    turns: readonly NoteTurn[],
    after: number,
    known: readonly NoteItem[],
  ): { text: string; toN: number } | null {
    const p = SessionNoteAskPolicy;
    const fresh = turns.filter((t) => t.n > after);
    const seen = turns.filter((t) => t.n <= after).slice(-SessionNotePolicy.BACK);
    const blocks = seen.map((t) => p.block(t, ' (앞에서 읽음)'));
    let left = p.ROOM - blocks.join('').length;
    let toN = 0;
    for (const t of fresh) {
      const block = p.block(t);
      if (block.length > left) break;
      left -= block.length;
      blocks.push(block);
      toN = t.n;
    }
    if (toN === 0) return null;
    const ends = known.map((k, i) => `c${i + 1} | ${PlanNotes.KIND[k.kind]} | ${k.n} | ${k.text}`);
    return {
      text: `있던 결론:\n${ends.join('\n') || '(없음)'}\n\n세션:\n${blocks.join('\n\n')}`,
      toN,
    };
  }

  private static block(t: NoteTurn, mark = ''): string {
    const say = SessionNotePolicy.clean(t.say);
    const cut = say.length > SessionNoteAskPolicy.SAY;
    const said = cut ? `${say.slice(0, SessionNoteAskPolicy.SAY)}…` : say;
    return `[${t.n}]${mark} ${t.day} 사람: ${said}\n답: ${t.answer}`;
  }
}
