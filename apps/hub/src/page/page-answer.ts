import {
  type PilotAct,
  type PilotAnswer,
  type Raw,
  readJson,
  readSaid,
  word,
} from '../desktop/pilot-answer';

// 페이지를 글로 보는 모델의 답 (docs/허브.md 8n장). 모양은 prompts-hub-page.md.
// 화면을 보는 모델과 같이, 읽을 수 없는 명령이 하나라도 있으면 답 전체를 못 읽은 것으로 본다

/** 번호나, 번호가 없으면 보이는 글 그대로 */
export type PageSpot = number | string;

export type PageAct =
  | { readonly kind: 'press'; readonly at: PageSpot }
  | { readonly kind: 'fill'; readonly n: number; readonly text: string }
  | { readonly kind: 'choose'; readonly n: number; readonly text: string }
  | { readonly kind: 'key'; readonly key: PageKey; readonly why: string }
  | { readonly kind: 'find'; readonly text: string }
  | { readonly kind: 'wait'; readonly ms: number }
  | { readonly kind: 'dialog'; readonly ok: boolean };

export const PAGE_KEYS = {
  Enter: 13,
  Escape: 27,
  Tab: 9,
  ArrowDown: 40,
  ArrowUp: 38,
} as const;
export type PageKey = keyof typeof PAGE_KEYS;

export interface PageAnswer extends Pick<PilotAnswer, 'say' | 'stuck' | 'read' | 'step' | 'done'> {
  readonly acts: readonly PageAct[];
  /** 끝난 모습이 크기 · 색 · 자리처럼 글로는 보이지 않는다: 화면으로 확인한다 */
  readonly see: boolean;
  /** 이 일의 이름. 정답지를 이 이름으로 남긴다 */
  readonly name: string | null;
}

const ACTS_MAX = 30;
const TEXT_MAX = 4000;
const WAIT_MAX = 3000;
/** 일의 이름: 따옴표 · 줄바꿈 없이 짧게 */
const NAME = /^[\p{L}\p{N}][\p{L}\p{N} ()/·-]{1,29}$/u;

export function readPage(text: string): PageAnswer | null {
  const raw = readJson(text);
  if (!raw) return null;
  const list = raw.do === undefined || raw.do === null ? [] : raw.do;
  if (!Array.isArray(list)) return null;
  const acts = list.flatMap((one) => read((one ?? {}) as Raw));
  if (acts.length > ACTS_MAX || acts.some((a) => a === null)) return null;
  return {
    ...readSaid(raw),
    acts: acts as PageAct[],
    done: raw.done === true,
    see: raw.see === true,
    name: NAME.test(word(raw.name, 40)) ? word(raw.name, 40) : null,
  };
}

function read(raw: Raw): (PageAct | null)[] {
  if (raw.press !== undefined) {
    const at = number(raw.press) ?? (word(raw.press, 200) || null);
    return [at === null ? null : { kind: 'press', at }];
  }
  if (Array.isArray(raw.fill)) return raw.fill.map((one) => pair('fill', (one ?? {}) as Raw));
  if (raw.choose !== undefined) return [pair('choose', (raw.choose ?? {}) as Raw)];
  if (typeof raw.key === 'string') {
    const key = (Object.keys(PAGE_KEYS) as PageKey[]).find((k) => k === raw.key);
    return [key ? { kind: 'key', key, why: word(raw.for, 20) } : null];
  }
  if (raw.find !== undefined) {
    const text = word(raw.find, 200);
    return [text ? { kind: 'find', text } : null];
  }
  if (typeof raw.wait === 'number' && raw.wait >= 0)
    return [{ kind: 'wait', ms: Math.min(raw.wait, WAIT_MAX) }];
  if (typeof raw.dialog === 'boolean') return [{ kind: 'dialog', ok: raw.dialog }];
  return [null];
}

function pair(kind: 'fill' | 'choose', raw: Raw): PageAct | null {
  const n = number(raw.n);
  const text = typeof raw.text === 'number' ? String(raw.text) : raw.text;
  if (n === null || typeof text !== 'string' || text.length > TEXT_MAX) return null;
  return { kind, n, text };
}

function number(raw: unknown): number | null {
  return typeof raw === 'number' && Number.isInteger(raw) && raw > 0 ? raw : null;
}

/** 사용법의 자취에 싣는 모양 (docs/허브.md 5r장). 기다리기 · 찾기는 싣지 않는다 */
export function trailOf(act: PageAct, name: string): PilotAct | null {
  switch (act.kind) {
    case 'press':
    case 'choose':
      return { kind: 'press', on: name, row: '', check: false };
    case 'fill':
      return { kind: 'type', text: act.text };
    case 'key':
      return { kind: 'key', key: act.key.toLowerCase(), why: act.why };
    default:
      return null;
  }
}
