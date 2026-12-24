import type { Opinion, OpinionWord } from './forge-opinion.gateway';
import type { ReviewItemRow } from './tables';

/** 표에 남기는 말 하나 */
export type ReviewWord = { readonly id: string; readonly author: string; readonly body: string };

type Known = Pick<
  ReviewItemRow,
  'status' | 'last_id' | 'said_at' | 'reply_status' | 'posted_id' | 'result'
>;
type Change = Partial<ReviewItemRow>;

// 리뷰 의견을 맡길지 정한다 (O6b 2026-12-24, docs/허브.md 5x). AI 없이 규칙으로만.
// 저장소 안의 사람이 줄에 달았거나 "변경 요청"으로 낸 것만 저절로 맡기고, 나머지는 목록에 두어 사람이 고른다
export class ReviewPolicy {
  static readonly MAX = 10;
  /** 마지막 말 뒤 이만큼 조용하면 모아서 맡긴다 */
  static readonly QUIET_MS = 2 * 60_000;
  /** 한 회차에 맡기는 의견 수와 글자 수 */
  static readonly ITEMS = 20;
  static readonly CHARS = 20_000;
  private static readonly ITEM_CHARS = 6000;

  /** 처음 보는 의견의 줄. 이미 해결된 것은 남기지 않는다 */
  static first(seen: Opinion): Change | null {
    if (seen.resolved) return null;
    const trusted = seen.words.some((w) => w.trusted);
    const take = trusted && (seen.kind === 'line' || seen.wanted);
    return { ...said(seen.words), ...(take ? waiting(seen.words) : { status: 'listed' }) };
  }

  /** 아는 의견에서 바뀐 것. 없으면 null */
  static again(known: Known, seen: Opinion): Change | null {
    // 고치는 중이거나 답글을 올리는 중이면 끝난 뒤에 본다
    if (known.status === 'asked' || known.reply_status === 'asked') return null;
    if (seen.resolved) return known.status === 'resolved' ? null : { status: 'resolved' };
    const fresh = ReviewPolicy.fresh(known, seen.words);
    const back = known.status === 'resolved' ? { status: 'listed' as const } : null;
    if (fresh.length === 0) return back;
    const take =
      fresh.some((w) => w.trusted) && (seen.kind === 'line' || seen.wanted || known.result);
    if (!take) return { ...said(seen.words), ...back };
    return { ...said(seen.words), ...waiting(fresh), ...ReviewPolicy.EMPTY };
  }

  /** 다시 맡길 때 비우는 칸 */
  static readonly EMPTY = {
    repair_id: null,
    result: null,
    reply: '',
    reply_status: null,
    reply_error: null,
    reply_asked_at: null,
    posted_id: null,
  } as const;

  /** 한 회차에 맡길 것: 앞에서부터 들어가는 만큼. 나머지는 다음 회차에 */
  static batch<T extends { talk: string }>(items: readonly T[]): T[] {
    let left = ReviewPolicy.CHARS;
    const taken: T[] = [];
    for (const item of items.slice(0, ReviewPolicy.ITEMS)) {
      left -= item.talk.length;
      if (left < 0 && taken.length > 0) break;
      taken.push(item);
    }
    return taken;
  }

  /** 의견에 오간 말. 길면 처음 말과 마지막 말들을 남긴다 */
  static talk(words: readonly ReviewWord[]): string {
    const [root, ...rest] = words.map((w) => `${w.author}: ${w.body}`);
    let text = root ?? '';
    const kept: string[] = [];
    let left = ReviewPolicy.ITEM_CHARS - text.length;
    for (const line of rest.reverse()) {
      left -= line.length;
      if (left < 0) break;
      kept.unshift(line);
    }
    if (kept.length < rest.length) text += '\n\n(가운데 말은 줄였다)';
    return [text, ...kept].join('\n\n');
  }

  /** 마지막으로 본 말 뒤에 달린 것. 우리가 올린 답글은 뺀다 */
  private static fresh(known: Known, words: readonly OpinionWord[]): readonly OpinionWord[] {
    const at = words.findIndex((w) => w.id === known.last_id);
    const later =
      at >= 0
        ? words.slice(at + 1)
        : words.filter((w) => Date.parse(w.at) > known.said_at.getTime());
    return later.filter((w) => w.id !== known.posted_id);
  }
}

function said(words: readonly OpinionWord[]): Change {
  const last = words.at(-1) as OpinionWord;
  return {
    comments: words.map(({ id, author, body }): ReviewWord => ({ id, author, body })),
    last_id: last.id,
    said_at: new Date(last.at),
  };
}

function waiting(words: readonly OpinionWord[]): Change {
  const last = Date.parse((words.at(-1) as OpinionWord).at);
  return { status: 'waiting', quiet_until: new Date(last + ReviewPolicy.QUIET_MS) };
}
