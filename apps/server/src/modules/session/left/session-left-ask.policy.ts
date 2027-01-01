import { PlanNotes } from '@moida/transcript';
import { type NoteTurn, SessionNotePolicy } from '../note/session-note.policy';
import type { NoteKind } from '../session.tables';

/** 아직 켜져 있는 "남음" 하나 */
export interface LeftItem {
  readonly id: string;
  readonly text: string;
  /** 그 말이 나온 회차의 때 */
  readonly at: Date;
  /** 그 회차의 마지막 답에서 정해진 것 */
  readonly origin: string;
}

/** 견줄 회차 하나: 때와 그 회차가 근거인 결론까지 */
export interface LeftTurn extends NoteTurn {
  readonly at: Date;
  readonly notes: readonly { readonly kind: NoteKind; readonly text: string }[];
}

/**
 * 남은 일과 그 뒤 회차를 낱말로 맞춰 빠른 모델에게 줄 글 (틀 session-left, prompts-notes.md). AI도 임베딩도 쓰지 않는다:
 * 낱말 둘 이상이 함께 나온 회차만 보이고, 맞는 회차가 없는 일은 묻지 않는다
 */
// biome-ignore lint/complexity/noStaticOnlyClass: 고르기와 글의 모양 한 곳
export class SessionLeftAskPolicy {
  static readonly ITEMS = 12;
  private static readonly TURNS = 4;
  private static readonly SHARED = 2;
  private static readonly ROOM = 24_000;
  private static readonly SAY = 200;
  private static readonly ANSWER = 600;
  private static readonly ORIGIN = 260;
  private static readonly WORD = /[a-z0-9][a-z0-9-]+|[가-힣]{2,}/g;
  private static readonly PARTICLE =
    /(으로|에서|에게|까지|부터|이다|하는|한다|했다|을|를|은|는|이|가|의|에|로|도|만|과|와)$/;

  /** 물을 것이 없으면 null. items는 k1부터의 차례 */
  static of(
    items: readonly LeftItem[],
    turns: readonly LeftTurn[],
  ): { text: string; items: readonly LeftItem[] } | null {
    const p = SessionLeftAskPolicy;
    const bodies = turns.map((t) => p.source(t).toLowerCase());
    const weight = new Map<string, number>();
    const idf = (w: string): number => {
      const had = weight.get(w);
      if (had !== undefined) return had;
      const v = Math.log(1 + bodies.length / (1 + bodies.filter((b) => b.includes(w)).length));
      weight.set(w, v);
      return v;
    };
    const asked = items
      .map((item) => ({ item, hits: p.match(item, turns, bodies, idf) }))
      .filter((a) => a.hits.length > 0)
      .sort((a, b) => (b.hits[0]?.score ?? 0) - (a.hits[0]?.score ?? 0))
      .slice(0, p.ITEMS);
    const kept: typeof asked = [];
    const shown = new Map<LeftTurn, string[]>();
    let left = p.ROOM;
    for (const a of asked) {
      const words = p.words(a.item.text);
      const size =
        a.item.text.length +
        p.ORIGIN +
        a.hits.reduce((n, h) => n + (shown.has(h.turn) ? 0 : p.block(h.turn, words).length), 0);
      if (size > left) continue;
      left -= size;
      kept.push(a);
      for (const h of a.hits) shown.set(h.turn, [...(shown.get(h.turn) ?? []), ...words]);
    }
    if (kept.length === 0) return null;
    const list = kept.map(({ item, hits }, i) => {
      const refs = hits.map((h) => h.turn.n).sort((a, b) => a - b);
      const from = p.window(item.origin, p.words(item.text), p.ORIGIN);
      return `k${i + 1} | ${p.day(item.at)} | ${item.text}\n  나온 곳: ${from || '(없음)'}\n  볼 회차: ${refs.join(', ')}`;
    });
    const blocks = [...shown].sort(([a], [b]) => a.n - b.n).map(([t, words]) => p.block(t, words));
    return {
      text: `남은 일:\n${list.join('\n')}\n\n그 뒤의 회차:\n${blocks.join('\n\n')}`,
      items: kept.map((a) => a.item),
    };
  }

  /** 모델이 옮겨 적을 수 있는 글: 사람 말 · 마지막 답 · 그 회차의 결론 */
  static source(t: LeftTurn): string {
    return SessionNotePolicy.clean(
      `${t.say}\n${t.answer}\n${t.notes.map((n) => n.text).join('\n')}`,
    );
  }

  private static match(
    item: LeftItem,
    turns: readonly LeftTurn[],
    bodies: readonly string[],
    idf: (w: string) => number,
  ): { turn: LeftTurn; score: number }[] {
    const p = SessionLeftAskPolicy;
    const words = p.words(item.text);
    return turns
      .flatMap((turn, i) => {
        if (turn.at <= item.at) return [];
        const hit = words.filter((w) => bodies[i]?.includes(w));
        if (hit.length < p.SHARED) return [];
        return [{ turn, score: hit.reduce((n, w) => n + idf(w), 0) }];
      })
      .sort((a, b) => b.score - a.score || b.turn.n - a.turn.n)
      .slice(0, p.TURNS);
  }

  /** 조사를 뗀 낱말들 (소문자) */
  static words(text: string): string[] {
    const p = SessionLeftAskPolicy;
    const found = text.toLowerCase().match(p.WORD) ?? [];
    return [
      ...new Set(
        found
          .map((w) => (/[가-힣]/.test(w) && w.length > 2 ? w.replace(p.PARTICLE, '') : w))
          .filter((w) => w.length > 1),
      ),
    ];
  }

  private static block(t: LeftTurn, words: readonly string[]): string {
    const p = SessionLeftAskPolicy;
    const notes = t.notes.map((n) => `\n결론: ${PlanNotes.KIND[n.kind]} · ${n.text}`).join('');
    return `[${t.n}] ${t.day} 사람: ${p.window(t.say, words, p.SAY)}\n답: ${p.window(t.answer, words, p.ANSWER)}${notes}`;
  }

  /** 낱말이 가장 많이 든 자리부터 max자 */
  private static window(text: string, words: readonly string[], max: number): string {
    const plain = SessionNotePolicy.clean(text);
    if (plain.length <= max) return plain;
    const low = plain.toLowerCase();
    let best = 0;
    let most = -1;
    for (let at = 0; at < plain.length; at += 60) {
      const part = low.slice(at, at + max);
      const n = words.filter((w) => part.includes(w)).length;
      if (n > most) [most, best] = [n, at];
    }
    return `${best > 0 ? '…' : ''}${plain.slice(best, best + max)}…`;
  }

  private static day(at: Date): string {
    return at.toISOString().slice(5, 10);
  }
}
