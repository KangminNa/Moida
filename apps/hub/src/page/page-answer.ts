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

/** 번호나 이름. 이름이면 이 답을 낼 때 아직 없던 것일 수 있다 (page-reach.ts) */
export type PageSpot = number | string;

export type PageAct =
  /** row면 at은 이름이 아니라 그 줄에 든 말이다 (8r-2장) */
  | {
      readonly kind: 'press' | 'double' | 'right';
      readonly at: PageSpot;
      readonly row?: true /** 이름이 여럿일 때 종류 (단추 · 링크) */;
      readonly as?: string;
    }
  | { readonly kind: 'drag'; readonly at: PageSpot; readonly to: PageSpot }
  /** 파일 고르는 칸이나, 누르면 파일 고르는 창이 열리는 단추 */
  | { readonly kind: 'file'; readonly at: PageSpot; readonly paths: readonly string[] }
  /** 커서가 있는 곳에 한 글자씩 (그림으로 그린 표) */
  | { readonly kind: 'type'; readonly text: string }
  /** 그 자리의 목록을 굴린다. at이 null이면 페이지, find가 있으면 그 글이 나올 때까지 */
  | {
      readonly kind: 'scroll';
      readonly at: PageSpot | null;
      readonly find: string;
      readonly up: boolean;
    }
  | { readonly kind: 'fill' | 'choose'; readonly at: PageSpot; readonly text: string }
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
  ArrowLeft: 37,
  ArrowRight: 39,
} as const;
export type PageKey = keyof typeof PAGE_KEYS;

export interface PageAnswer extends Pick<PilotAnswer, 'say' | 'stuck' | 'read' | 'step' | 'done'> {
  readonly acts: readonly PageAct[];
  /** 이 답의 명령을 다 하면 할 일에 남는 것이 없다 */
  readonly last: boolean;
  /** 끝난 모습이 크기 · 색 · 자리처럼 글로는 보이지 않는다: 화면으로 확인한다 */
  readonly see: boolean;
  /** 이 일의 이름. 정답지를 이 이름으로 남긴다 */
  readonly name: string | null;
}

const ACTS_MAX = 30;
const TEXT_MAX = 4000;
const WAIT_MAX = 3000;
const FILES_MAX = 10;
/** 한 글자씩 치는 것은 느리다 */
const LETTERS_MAX = 1500;
/** 일의 이름: 따옴표 · 줄바꿈 없이 짧게 */
const NAME = /^[\p{L}\p{N}][\p{L}\p{N} ()/·-]{1,29}$/u;

/** 남은 일이 없다. 작은 모델은 됐는지 보는 것을 남은 일로 적기도 한다 ("목록에 있는지 확인"): 그것은 앱이 한다 */
const NO_REST = /^(없음|없습니다|none)\.?$/i;
const ONLY_CHECK = /(는지|결과|상태)\s*확인(하기)?\.?$/;
const MORE = /[,·/]|그리고| (후|뒤|및|다음)|[가-힣]고 /;
const done = (rest: string) => NO_REST.test(rest) || (ONLY_CHECK.test(rest) && !MORE.test(rest));

export function readPage(text: string): PageAnswer | null {
  const raw = readJson(text);
  if (!raw) return null;
  const list = raw.do === undefined || raw.do === null ? [] : raw.do;
  if (!Array.isArray(list)) return null;
  const acts = list.flatMap((one) => read((one ?? {}) as Raw));
  if (acts.length > ACTS_MAX || acts.some((a) => a === null)) return null;
  const said = readSaid(raw);
  return {
    ...said,
    // 지도를 보고 먼저 판단한 말(map-book.ts)은 사람에게 보이지 않는다
    say: said.say.replace(/^지도에 (있|없)음[:.,]?\s*/, ''),
    acts: acts as PageAct[],
    last: done(word(raw.rest, 80)),
    done: raw.done === true,
    see: raw.see === true,
    name: NAME.test(word(raw.name, 40)) ? word(raw.name, 40) : null,
  };
}

function read(raw: Raw): (PageAct | null)[] {
  if (raw.row !== undefined) {
    const at = word(raw.row, 200);
    return [at ? { kind: 'press', at, row: true } : null];
  }
  for (const kind of ['press', 'double', 'right'] as const) {
    if (raw[kind] === undefined) continue;
    const at = spot(raw[kind]);
    const as = typeof at === 'string' ? word(raw.as, 20) : '';
    return [at === null ? null : { kind, at, ...(as ? { as } : {}) }];
  }
  if (raw.drag !== undefined) {
    const at = spot(raw.drag);
    const to = spot(raw.to);
    return [at === null || to === null ? null : { kind: 'drag', at, to }];
  }
  if (raw.file !== undefined) {
    const at = spot(raw.file);
    const paths = [raw.path].flat().map((p) => word(p, 1000));
    const ok = at !== null && paths.length > 0 && paths.length <= FILES_MAX && paths.every(Boolean);
    return [ok ? { kind: 'file', at, paths } : null];
  }
  if (raw.type !== undefined) {
    const text = typeof raw.type === 'number' ? String(raw.type) : raw.type;
    const ok = typeof text === 'string' && text !== '' && text.length <= LETTERS_MAX;
    return [ok ? { kind: 'type', text } : null];
  }
  if (raw.scroll !== undefined) {
    const at = raw.scroll === 'page' ? null : spot(raw.scroll);
    if (at === null && raw.scroll !== 'page') return [null];
    return [{ kind: 'scroll', at, find: word(raw.find, 200), up: raw.up === true }];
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
  const at = spot(raw.n ?? raw.on);
  const text = typeof raw.text === 'number' ? String(raw.text) : raw.text;
  if (at === null || typeof text !== 'string' || text.length > TEXT_MAX) return null;
  return { kind, at, text };
}

function spot(raw: unknown): PageSpot | null {
  return number(raw) ?? (word(raw, 200) || null);
}

function number(raw: unknown): number | null {
  return typeof raw === 'number' && Number.isInteger(raw) && raw > 0 ? raw : null;
}

/** 끈 것과 놓은 곳, 고르는 목록과 고른 것의 이름 사이 */
export const DRAGGED = ' → ';

/** 사용법의 자취에 싣는 모양 (docs/허브.md 5r장). 기다리기 · 찾기는 싣지 않는다 */
export function trailOf(act: PageAct, name: string): PilotAct | null {
  switch (act.kind) {
    case 'press':
      return { kind: 'press', on: name, row: '', check: false };
    case 'choose': {
      const [from = '', on = ''] = name.split(DRAGGED);
      return { kind: 'press', on, row: '', check: false, ...(from ? { from } : {}) };
    }
    case 'double':
      return { kind: 'double', x: 0, y: 0, on: name };
    case 'right':
    case 'file':
      return { kind: act.kind, on: name };
    case 'drag': {
      const [on = '', to = ''] = name.split(DRAGGED);
      return { kind: 'drag', on, to };
    }
    case 'fill':
    case 'type':
      return { kind: 'type', text: act.text };
    case 'key':
      return { kind: 'key', key: act.key.toLowerCase(), why: act.why };
    default:
      return null;
  }
}
