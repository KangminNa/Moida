import type { Field } from './api-shape';
import { isMap, type Json } from './site-call';

// 저장하는 API 하나 (hub.site_apis, docs/허브.md 8o장): 주소의 모양 · 넣는 값 · 답의 칸 이름.
// 쿠키 · 토큰 · 읽은 글은 여기 없다. 로그인에 쓰는 값은 "페이지의 어디에 있는지"만 적고, 부를 때 그 페이지 안에서 채운다

/** 페이지에서 값을 찾는 자리. name은 그 자리의 이름, part는 저장된 JSON 안의 길 */
export interface PageSpot {
  readonly from: 'cookie' | 'meta' | 'input' | 'local' | 'session';
  readonly name: string;
  readonly part?: readonly string[];
  /** 값 앞에 붙는 말 (Bearer ) */
  readonly before?: string;
}

/** 요청의 칸 하나를 무엇으로 채우는가 */
export type Fill =
  /** 늘 같은 값 */
  | { readonly is: 'fixed'; readonly value: Json }
  /** 부르는 쪽이 넣는 값. usual이 없으면 꼭 넣어야 한다 */
  | {
      readonly is: 'input';
      readonly name: string;
      readonly type: 'text' | 'number' | 'flag';
      readonly usual?: Json;
    }
  | { readonly is: 'page'; readonly spot: PageSpot }
  /** 지금 시각 (ms) */
  | { readonly is: 'now' };

export interface Slot {
  readonly in: 'path' | 'query' | 'header' | 'body';
  /** path는 몇 번째 마디인지, 나머지는 이름의 길 */
  readonly at: readonly (string | number)[];
  readonly fill: Fill;
}

export interface ApiPlan {
  readonly method: 'GET' | 'POST';
  readonly origin: string;
  /** /api/notes/{noteId} */
  readonly path: string;
  readonly body: 'json' | 'form' | null;
  readonly slots: readonly Slot[];
  /** 답에서 쓰는 칸 */
  readonly fields: readonly Field[];
}

export interface Ready {
  readonly method: string;
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string | null;
}

/** 페이지 안에서 채울 자리 표시. 실제 값은 이 앱이 보지 않는다 */
export const HOLE = (i: number) => `__moida_${i}__`;
const HOLED = /__moida_/;

export function inputsOf(plan: ApiPlan): { name: string; type: string; usual?: Json }[] {
  return plan.slots.flatMap(({ fill }) => {
    if (fill.is !== 'input') return [];
    const { name, type, usual } = fill;
    return [{ name, type, ...(usual === undefined ? {} : { usual }) }];
  });
}

/** 넣은 값이 모자라거나 종류가 다르다 */
export class InputWrong extends Error {}

/** 값을 채운 요청과, 페이지 안에서 채울 자리들 */
export function fill(
  plan: ApiPlan,
  given: Readonly<Record<string, unknown>>,
  now: number,
): { ready: Ready; holes: readonly PageSpot[] } {
  const known = new Set(inputsOf(plan).map((i) => i.name));
  for (const name of Object.keys(given))
    if (!known.has(name))
      throw new InputWrong(
        `${name}: 이 API에 없는 값이에요 (${[...known].join(', ') || '넣을 값 없음'})`,
      );
  const holes: PageSpot[] = [];
  const parts = plan.path.split('/');
  const query = new URLSearchParams();
  const headers: Record<string, string> = {};
  let body: Json = null;
  for (const slot of plan.slots) {
    const value = worth(slot.fill, given, now, holes);
    if (slot.in === 'path') parts[slot.at[0] as number] = encodeURIComponent(String(value));
    else if (slot.in === 'query') query.append(String(slot.at[0]), plain(value));
    else if (slot.in === 'header') headers[String(slot.at[0])] = plain(value);
    else body = put(body, slot.at, value);
  }
  const search = query.size > 0 ? `?${query}` : '';
  const sent =
    plan.body === 'json'
      ? JSON.stringify(body ?? {})
      : plan.body === 'form'
        ? new URLSearchParams(
            Object.entries(isMap(body) ? body : {}).map(([k, v]) => [k, plain(v)]),
          ).toString()
        : null;
  if (plan.body)
    headers['content-type'] =
      plan.body === 'json'
        ? 'application/json'
        : 'application/x-www-form-urlencoded; charset=UTF-8';
  const url = `${plan.origin}${parts.join('/')}${search}`;
  return { ready: { method: plan.method, url, headers, body: sent }, holes };
}

function worth(
  how: Fill,
  given: Readonly<Record<string, unknown>>,
  now: number,
  holes: PageSpot[],
): Json {
  if (how.is === 'fixed') return how.value;
  if (how.is === 'now') return now;
  if (how.is === 'page') {
    holes.push(how.spot);
    return HOLE(holes.length - 1);
  }
  const v = given[how.name] ?? how.usual;
  if (v === undefined || v === null) throw new InputWrong(`${how.name}: 값이 필요해요`);
  if (how.type === 'number') {
    const n = typeof v === 'number' ? v : /^-?\d{1,18}$/.test(String(v)) ? Number(v) : Number.NaN;
    if (!Number.isFinite(n)) throw new InputWrong(`${how.name}: 숫자여야 해요`);
    return n;
  }
  if (how.type === 'flag') {
    if (typeof v !== 'boolean') throw new InputWrong(`${how.name}: true나 false여야 해요`);
    return v;
  }
  if ((typeof v !== 'string' && typeof v !== 'number') || String(v).length > 500)
    throw new InputWrong(`${how.name}: 500자까지의 글이어야 해요`);
  // 넣은 글이 자리 표시면 페이지의 토큰이 그 자리에 채워져 엉뚱한 칸으로 나간다
  if (HOLED.test(String(v))) throw new InputWrong(`${how.name}: 쓸 수 없는 글이에요`);
  return String(v);
}

const plain = (v: Json) =>
  v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);

function put(root: Json, at: readonly (string | number)[], value: Json): Json {
  const [step, ...rest] = at;
  if (step === undefined) return value;
  if (typeof step === 'number') {
    const list = Array.isArray(root) ? [...(root as Json[])] : [];
    list[step] = put(list[step] ?? null, rest, value);
    return list;
  }
  const map = isMap(root) ? root : {};
  return { ...map, [step]: put(map[step] ?? null, rest, value) };
}
