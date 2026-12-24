import { sameWords } from '../desktop/same-words';

// 지켜보는 대화창에서 읽은 줄들 (V5b, docs/허브.md 5z-3장). 무엇이 새 말인지는 모델에게 묻지 않고 앞에 읽은 줄과 견준다

export interface ChatLine {
  readonly who: 'them' | 'me';
  readonly text: string;
}

/** 읽은 화면 한 번 (prompts-hub-watch.md의 답) */
export interface ChatPage {
  readonly with: string;
  readonly lines: readonly ChatLine[];
  readonly typing: boolean;
  readonly group: boolean;
}

const LINES_MAX = 12;
const TEXT_MAX = 1000;
/** 이어지는 자리를 찾을 때 견주는 끝의 줄 수 */
const TAIL = 3;
/** 끝 줄을 잘못 읽었을 때 거슬러 보는 줄 수 */
const MISREAD = 2;

/** 답 글 → 화면. 못 읽으면 null (반만 읽은 대화로 답하지 않는다) */
export function readChat(text: string): ChatPage | null {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  } catch {
    return null;
  }
  const name = typeof raw.with === 'string' ? raw.with.trim().slice(0, 80) : '';
  if (!name || !Array.isArray(raw.lines)) return null;
  const lines: ChatLine[] = [];
  for (const one of raw.lines) {
    if (!Array.isArray(one) || (one[0] !== 'them' && one[0] !== 'me')) return null;
    if (typeof one[1] !== 'string') return null;
    const said = one[1].trim().slice(0, TEXT_MAX);
    if (said) lines.push({ who: one[0], text: said });
  }
  return {
    with: name,
    lines: lines.slice(-LINES_MAX),
    typing: raw.typing === true,
    group: raw.group === true,
  };
}

/** 앞에 읽은 줄 뒤에 더해진 줄. 이어지는 자리를 못 찾으면 null (위로 올려 보는 중이거나 다른 대화) */
export function freshLines(
  before: readonly ChatLine[],
  now: readonly ChatLine[],
): ChatLine[] | null {
  if (before.length === 0) return [...now];
  for (let slip = 0; slip <= Math.min(MISREAD, before.length - 1); slip++) {
    const known = before.slice(0, before.length - slip);
    const lost = before.slice(before.length - slip);
    for (let end = now.length - slip; end > 0; end--) {
      if (!joins(known, now.slice(0, end))) continue;
      // 잘못 읽은 끝 줄은 새 말로 세지 않는다: 그 자리의 줄로 본다
      if (lost.every((line, i) => now[end + i]?.who === line.who)) return now.slice(end + slip);
    }
  }
  return null;
}

/** 끝 줄이 같고, 그 앞 두 줄 가운데 하나라도 같은가 (같은 말이 되풀이되는 대화에서 엉뚱한 자리에 붙지 않게) */
function joins(known: readonly ChatLine[], now: readonly ChatLine[]): boolean {
  const same = (back: number) => {
    const a = known.at(-back);
    const b = now.at(-back);
    return a !== undefined && b !== undefined && a.who === b.who && sameWords(a.text, b.text);
  };
  if (!same(1)) return false;
  const around = Math.min(TAIL, known.length, now.length);
  if (around === 1) return true;
  for (let back = 2; back <= around; back++) if (same(back)) return true;
  return false;
}

/** 같은 사람인가: 띄어쓰기와 끝의 님 · 씨는 보지 않는다. 비슷한 이름은 다른 사람이다 */
export function samePerson(a: string, b: string): boolean {
  const plain = (name: string) =>
    name
      .normalize('NFC')
      .replace(/\s+/g, '')
      .replace(/[님씨]$/, '')
      .toLowerCase();
  return plain(a) !== '' && plain(a) === plain(b);
}
