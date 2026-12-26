import type { ApiPlan, Fill, PageSpot, Slot } from './api-plan';
import { type Field, fieldsOf } from './api-shape';
import { type Refusal, refusal, words } from './api-verdict';
import { isMap, type Json, readBody, type SiteCall } from './site-call';

// 오간 요청에서 다시 부를 수 있는 읽기 API를 찾는다 (docs/허브.md 8o장).
// 같은 주소 모양끼리 모으고, 요청의 칸마다 무엇으로 채울지 정한다. 채울 방법을 모르는 칸이 있으면 버린다

/** 배운 API 후보. 사람이 허락하기 전이라 저장하지 않은 것 */
export interface Found {
  readonly plan: ApiPlan;
  /** 넣는 값마다 이번에 본 값 (고를 때만 보고 저장하지 않는다) */
  readonly seen: Readonly<Record<string, Json>>;
  readonly fields: readonly Field[];
  /** 이번에 온 답. 읽기인지 따로 물을 때만 쓴다 */
  readonly answer: Json;
  readonly times: number;
}

export interface Dropped {
  readonly method: string;
  readonly path: string;
  /** signed: 요청마다 새로 만드는 값이 든다 */
  readonly why: Refusal | 'signed';
}

/** 페이지에 물을 것: 이 값이 페이지의 어디에 있는가 */
export interface Hunt {
  readonly name: string;
  readonly value: string;
}
export type Finder = (hunts: readonly Hunt[]) => Promise<readonly (PageSpot | null)[]>;

/** 브라우저가 늘 붙이거나, 없어도 되는 머리말 */
const PLAIN =
  /^(accept|accept-language|accept-encoding|content-type|content-length|user-agent|referer|origin|host|connection|cookie|cache-control|pragma|priority|dnt|if-.*|sec-.*|upgrade-insecure-requests|.*(request|trace|correlation|span)-?id|traceparent|tracestate|sentry-trace|baggage|newrelic)$/i;
const TOKEN = /token|csrf|xsrf|sign|nonce|hash|secret|auth|jwt|sess(ion)?(id|key)?$|apikey/i;
const CLOCK = /^(_|t|ts|_t|time|timestamp|nocache|cb|rnd|rand|random)$/i;
const ID = /^(id|no|seq|idx|key|num|sn|uid|code|cursor)$/;
const DOING =
  /^(mode|cmd|command|act|action|method|op|operation|operationname|func|function|jsonrpc|version)$/i;
const GRAPH = /^\s*(query\b|fragment\b|\{)/;
/** 하는 일을 적은 칸인가. query는 GraphQL일 때만 (찾는 말일 때가 많다) */
const does = (name: string, value: Json) =>
  name === 'query' ? typeof value === 'string' && GRAPH.test(value) : DOING.test(name);
/** 찾는 말 · 사람을 가리키는 칸: 본 값을 저장하지 않는다 */
const OWN = /keyword|search|^q$|query|word|term|name|user|emp|mail|phone|tel|birth|addr/i;
/** 그대로 저장해도 되는 값: 짧은 숫자 · 말. 사람의 글이나 이름일 수 있는 것은 담지 않는다 */
const SAFE = /^[A-Za-z][A-Za-z0-9_.\-,:]{0,39}$/;
const FOUND_MAX = 40;

export async function learn(
  calls: readonly SiteCall[],
  find: Finder,
): Promise<{ found: Found[]; dropped: Dropped[] }> {
  const groups = new Map<string, SiteCall[]>();
  const dropped = new Map<string, Dropped>();
  for (const call of calls) {
    const why = refusal(call);
    const key = keyOf(call);
    if (why) {
      const path = shapeOf(new URL(call.url).pathname);
      dropped.set(key, { method: call.method, path, why });
      continue;
    }
    groups.set(key, [...(groups.get(key) ?? []), call]);
  }
  const found: Found[] = [];
  for (const [key, group] of groups) {
    // 한 번이라도 바꾸는 일로 쓰인 모양이면 읽을 때 것도 버린다
    const before = dropped.get(key);
    if (before && before.why !== 'no_answer') continue;
    const one = await build(group, find);
    if (one) found.push(one);
    else {
      const last = group.at(-1) as SiteCall;
      const path = shapeOf(new URL(last.url).pathname);
      dropped.set(key, { method: last.method, path, why: 'signed' });
    }
  }
  return { found: found.slice(0, FOUND_MAX), dropped: [...dropped.values()].slice(0, FOUND_MAX) };
}

const isId = (part: string) =>
  /^\d+$/.test(part) ||
  /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(part) ||
  (part.length >= 6 && /\d/.test(part) && /^[A-Za-z0-9_-]+$/.test(part) && !/\.\w+$/.test(part)) ||
  (part.length >= 3 &&
    /\d{2}/.test(part) &&
    !/^v\d+$/i.test(part) &&
    /^[A-Za-z]{0,5}[_-]?\d+$/.test(part));

const shapeOf = (path: string) =>
  path
    .split('/')
    .map((p) => (isId(p) ? '{}' : p))
    .join('/');

/** 같은 API인가: 방식 · 주소 모양 · 하는 일을 적은 칸 */
function keyOf(call: SiteCall): string {
  const url = new URL(call.url);
  const body = readBody(call.body)?.value ?? null;
  const doing = [...url.searchParams].filter(([k, v]) => does(k, v)).map(([k, v]) => `${k}=${v}`);
  const list = Array.isArray(body) ? body : [body];
  for (const one of list)
    if (isMap(one))
      for (const [k, v] of Object.entries(one))
        if (does(k, v) && typeof v === 'string') doing.push(`${k}=${v}`);
  return `${call.method} ${url.origin}${shapeOf(url.pathname)} ${doing.sort().join('&')}`;
}

interface Leaf {
  readonly in: Slot['in'];
  readonly at: Slot['at'];
  readonly name: string;
  readonly value: Json;
}

function leavesOf(call: SiteCall): Leaf[] {
  const url = new URL(call.url);
  const out: Leaf[] = [];
  const parts = url.pathname.split('/');
  parts.forEach((p, i) => {
    if (isId(p))
      out.push({
        in: 'path',
        at: [i],
        name: idName(parts[i - 1] ?? ''),
        value: decodeURIComponent(p),
      });
  });
  for (const [k, v] of url.searchParams) out.push({ in: 'query', at: [k], name: k, value: v });
  for (const [k, v] of Object.entries(call.headers))
    if (!PLAIN.test(k)) out.push({ in: 'header', at: [k], name: k, value: v });
  const walk = (value: Json, at: (string | number)[]): void => {
    if (Array.isArray(value) && value.length > 0)
      value.forEach((v, i) => void walk(v as Json, [...at, i]));
    else if (isMap(value) && Object.keys(value).length > 0)
      for (const [k, v] of Object.entries(value)) walk(v, [...at, k]);
    else {
      const name = String([...at].reverse().find((s) => typeof s === 'string') ?? 'value');
      out.push({ in: 'body', at, name, value });
    }
  };
  const body = readBody(call.body);
  if (body) walk(body.value, []);
  return out;
}

/** /messages/{}: messageId */
function idName(before: string): string {
  const w = words(before);
  const last = w.pop();
  if (!last) return 'id';
  const one = last.replace(/ies$/, 'y').replace(/([^s])s$/, '$1');
  return `${[...w, one].map((x, i) => (i ? x[0]?.toUpperCase() + x.slice(1) : x)).join('')}Id`;
}

async function build(group: readonly SiteCall[], find: Finder): Promise<Found | null> {
  const last = group.at(-1) as SiteCall;
  const url = new URL(last.url);
  const all = group.map(leavesOf);
  const leaves = all.at(-1) as Leaf[];
  const id = (l: Leaf) => `${l.in}:${l.at.join('.')}`;
  const others = all.map((list) => new Map(list.map((l) => [id(l), l.value])));
  const names = new Set<string>();
  const slots: Slot[] = [];
  const seen: Record<string, Json> = {};
  const hunts: { leaf: Leaf; same: boolean }[] = [];
  for (const leaf of leaves) {
    const same = others.every((m) => !m.has(id(leaf)) || m.get(id(leaf)) === leaf.value);
    const how = fillOf(leaf, same, last.at);
    if (how === 'hunt') {
      hunts.push({ leaf, same });
      continue;
    }
    if (how.is === 'input') {
      const name = unique(leaf.name, names);
      seen[name] = leaf.value;
      slots.push({ in: leaf.in, at: leaf.at, fill: { ...how, name } });
    } else slots.push({ in: leaf.in, at: leaf.at, fill: how });
  }
  if (hunts.length > 0) {
    const spots = await find(
      hunts.map(({ leaf }) => ({ name: leaf.name, value: String(leaf.value) })),
    );
    for (const [i, { leaf }] of hunts.entries()) {
      const spot = spots[i];
      if (!spot) return null;
      slots.push({ in: leaf.in, at: leaf.at, fill: { is: 'page', spot } });
    }
  }
  const path = url.pathname.split('/').map((p, i) => {
    const slot = slots.find((s) => s.in === 'path' && s.at[0] === i);
    return slot?.fill.is === 'input' ? `{${slot.fill.name}}` : p;
  });
  const fields = new Map<string, Field>();
  for (const call of group)
    for (const f of fieldsOf(call.answer)) if (!fields.has(f.at)) fields.set(f.at, f);
  const plan: ApiPlan = {
    method: last.method as 'GET' | 'POST',
    origin: url.origin,
    path: path.join('/'),
    body: readBody(last.body)?.kind ?? null,
    slots,
    fields: [],
  };
  return { plan, seen, fields: [...fields.values()], answer: last.answer, times: group.length };
}

function unique(name: string, names: Set<string>): string {
  const base = name.replace(/[^\p{L}\p{N}_]+/gu, '_').slice(0, 40) || 'value';
  let one = base;
  for (let i = 2; names.has(one); i++) one = `${base}${i}`;
  names.add(one);
  return one;
}

/** 칸 하나를 무엇으로 채울까. hunt면 페이지에서 찾아야 한다 */
function fillOf(leaf: Leaf, same: boolean, at: number): Fill | 'hunt' {
  const { value, name } = leaf;
  if (value === null || typeof value === 'object') return { is: 'fixed', value };
  const text = String(value);
  const number = typeof value === 'number' || (leaf.in !== 'body' && /^-?\d{1,15}$/.test(text));
  if (/^\d{13}$/.test(text) && Math.abs(Number(text) - at) < 60_000 && (CLOCK.test(name) || !same))
    return { is: 'now' };
  if (leaf.in === 'header')
    return same && SAFE.test(text) && !TOKEN.test(name) ? { is: 'fixed', value } : 'hunt';
  if (leaf.in === 'path') return { is: 'input', name, type: 'text' };
  if (does(name, value)) return { is: 'fixed', value };
  if (TOKEN.test(name) && text.length >= 8) return 'hunt';
  if (CLOCK.test(name) && text.length > 6) return 'hunt';
  const type = typeof value === 'boolean' ? 'flag' : typeof value === 'number' ? 'number' : 'text';
  const own = words(name).at(-1) ?? '';
  const usual =
    same &&
    !ID.test(own) &&
    (text === '' || !OWN.test(name)) &&
    (type === 'flag' ||
      text === '' ||
      (number && text.length <= 4) ||
      (type === 'text' && SAFE.test(text)));
  return usual ? { is: 'input', name, type, usual: value } : { is: 'input', name, type };
}
