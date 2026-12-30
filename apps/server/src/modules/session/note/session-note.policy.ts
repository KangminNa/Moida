import { PlanCards } from '@moida/transcript';
import type { NoteKind } from '../session.tables';
import type { NoteLine } from './session-note';

/** 모델에게 보여 준 회차 하나 */
export interface NoteTurn {
  readonly n: number;
  /** 월-일 */
  readonly day: string;
  readonly say: string;
  /** 그 회차의 마지막 답 */
  readonly answer: string;
}

/** 모델이 낸 줄 */
export interface NoteFound {
  readonly kind: NoteKind;
  readonly text: string;
  /** 없어진 것의 이름. 없으면 빈 글 */
  readonly gone: string;
  readonly turn: number;
}

// 결론으로 남겨도 되는 줄인가 (docs/세션.md 13장). 모델의 답은 믿지 않고 서버가 근거 회차와 글자로 맞춰 본다:
// 없는 회차 · 근거에 없는 숫자나 커밋 번호 · 근거에 한 낱말도 없는 "없어진 것"을 든 줄은 버린다. 뜻이 맞는지까지는 보지 못한다
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 규칙 한 곳
export class SessionNotePolicy {
  static readonly NOTE_MAX = 300;
  private static readonly TEXT_MAX = 160;
  private static readonly GONE_MAX = 100;
  /** 승인이 이어질 때 앞으로 더 보는 회차 수 */
  static readonly BACK = 2;
  private static readonly HASH = /(?<![0-9a-z])(?=[0-9a-f]*\d)[0-9a-f]{7,40}(?![0-9a-z])/gi;
  private static readonly NUMBER = /\d[\d,.]*\d/g;

  static clean(text: string): string {
    return text.replace(/\s+/g, ' ').trim();
  }

  /** 근거가 되는 회차들: 짧은 승인이면 승인한 제안이 있는 앞 회차까지 (둘까지) */
  static evidence(turns: readonly NoteTurn[], n: number): NoteTurn[] {
    let at = turns.findIndex((t) => t.n === n);
    if (at < 0) return [];
    const out = [turns[at] as NoteTurn];
    while (
      at > 0 &&
      out.length <= SessionNotePolicy.BACK &&
      PlanCards.isApproval((turns[at] as NoteTurn).say)
    )
      out.unshift(turns[--at] as NoteTurn);
    return out;
  }

  /** 남길 줄. 근거가 맞지 않으면 null. turns는 보여 준 회차 모두, after까지는 앞에서 읽은 것 */
  static settle(found: NoteFound, turns: readonly NoteTurn[], after: number): NoteLine | null {
    const p = SessionNotePolicy;
    const text = p.clean(found.text);
    const gone = p.clean(found.gone);
    if (!text || text.length > p.TEXT_MAX || gone.length > p.GONE_MAX || found.turn <= after)
      return null;
    const proof = p.evidence(turns, found.turn);
    const [first] = proof;
    if (!first) return null;
    const said = p.plain(proof.map((t) => `${t.day} ${t.say} ${t.answer}`).join('\n'));
    if (!p.facts(`${text} ${gone}`).every((fact) => said.includes(fact))) return null;
    if (gone && !p.named(gone, said)) return null;
    const line = gone && !text.includes(gone) ? `${text} (없어진 것: ${gone})` : text;
    return { kind: found.kind, text: line, fromN: first.n, n: found.turn };
  }

  /** 지어내기 쉬운 것: 커밋 번호와 두 자리부터의 숫자 */
  private static facts(text: string): string[] {
    const plain = SessionNotePolicy.plain(text);
    return [
      ...(plain.match(SessionNotePolicy.HASH) ?? []),
      ...(plain.replace(SessionNotePolicy.HASH, ' ').match(SessionNotePolicy.NUMBER) ?? []),
    ];
  }

  /** 없어진 것의 이름에서 낱말 하나는 근거에 있어야 한다 */
  private static named(gone: string, said: string): boolean {
    const words = SessionNotePolicy.plain(gone).match(/[a-z0-9]{2,}|[가-힣]{2,}/g) ?? [];
    return words.some((w) => said.includes(w) || (w.length > 2 && said.includes(w.slice(0, -1))));
  }

  /** 천 단위 쉼표를 떼고 소문자로 */
  private static plain(text: string): string {
    return text.toLowerCase().replace(/(\d),(?=\d{3})/g, '$1');
  }
}
