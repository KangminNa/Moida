import { isMap, type Json, type JsonMap } from './site-call';

// 답의 모양 (docs/허브.md 8o장): 칸 이름과 종류만. 값은 담지 않는다.
// 부를 때마다 고른 칸이 그대로 있는지 보고, 다르면 결과를 쓰지 않는다

export type FieldType = 'text' | 'number' | 'flag' | 'list' | 'group';

/** 칸 하나. at은 data.items[].title처럼 적는다. []는 목록의 줄마다 */
export interface Field {
  readonly at: string;
  readonly type: FieldType;
}

const FIELDS_MAX = 200;
const DEPTH_MAX = 7;
/** 이름이 아니라 번호 · id인 칸 */
const KEYED = /^\d+$|^[0-9a-f]{8}-|^[0-9a-f]{16,}$/i;

function typeOf(v: Json): FieldType | null {
  if (v === null) return null;
  if (Array.isArray(v)) return 'list';
  if (typeof v === 'object') return 'group';
  return typeof v === 'string' ? 'text' : typeof v === 'number' ? 'number' : 'flag';
}

/** 답 하나의 칸들. 번호가 이름인 칸은 담지 않는다 */
export function fieldsOf(answer: Json): Field[] {
  const out = new Map<string, FieldType>();
  const walk = (value: Json, at: string, depth: number): void => {
    const type = typeOf(value);
    if (type === null || depth > DEPTH_MAX || out.size >= FIELDS_MAX) return;
    if (at) out.set(at, out.get(at) ?? type);
    if (Array.isArray(value))
      for (const one of value.slice(0, 30)) walk(one as Json, `${at}[]`, depth + 1);
    else if (isMap(value))
      for (const [name, v] of Object.entries(value))
        if (!KEYED.test(name) && !/[.[\]]/.test(name))
          walk(v, at ? `${at}.${name}` : name, depth + 1);
  };
  walk(answer, '', 0);
  return [...out]
    .filter(([at, type]) => type !== 'group' || !at.endsWith('[]'))
    .map(([at, type]) => ({ at, type }));
}

const steps = (at: string) => at.replace(/\[\]/g, '.[]').split('.').filter(Boolean);

export type Picked =
  | { readonly ok: true; readonly value: Json }
  | { readonly ok: false; readonly lost: string };

/**
 * 답에서 고른 칸만 남긴다. 저장한 모양과 다르면 어느 칸인지 돌려준다.
 * 목록이 비면 그대로 비고, 줄이 있으면 고른 칸이 적어도 한 줄에는 있어야 한다. null은 값이 없는 것으로 본다
 */
export function pick(answer: Json, fields: readonly Field[]): Picked {
  let out: Json | undefined;
  for (const field of fields) {
    const got = take(answer, steps(field.at), field.type);
    if (got === LOST) return { ok: false, lost: field.at };
    out = merge(out, got);
  }
  return { ok: true, value: out ?? null };
}

const LOST = Symbol('lost');

function take(value: Json, path: readonly string[], type: FieldType): Json | typeof LOST {
  const [step, ...rest] = path;
  if (step === undefined) {
    const now = typeOf(value);
    return now === null || now === type ? value : LOST;
  }
  if (step === '[]') {
    if (!Array.isArray(value)) return LOST;
    const rows = value.map((one) => take(one as Json, rest, type));
    if (rows.length > 0 && rows.every((r) => r === LOST)) return LOST;
    // 어떤 줄에만 없는 칸은 빈 값이지만 종류가 다른 것은 바뀐 것이다
    if (value.some((one, i) => rows[i] === LOST && !missing(one as Json, rest))) return LOST;
    return rows.map((r) => (r === LOST ? null : r));
  }
  if (!isMap(value) || !(step in value)) return LOST;
  const next = value[step] as Json;
  // 묶음이 비어 온 것(null)은 값이 없는 것이다
  return next === null ? { [step]: null } : wrap(step, take(next, rest, type));
}

function wrap(step: string, got: Json | typeof LOST): Json | typeof LOST {
  return got === LOST ? LOST : { [step]: got };
}

/** 이 줄에는 그 칸이 아예 없는가 */
function missing(value: Json, path: readonly string[]): boolean {
  let now: Json = value;
  for (const step of path) {
    if (step === '[]' || !isMap(now)) return false;
    if (!(step in now)) return true;
    now = (now as JsonMap)[step] as Json;
  }
  return false;
}

/** 같은 답에서 뽑은 둘을 한 모양으로 */
function merge(a: Json | undefined, b: Json): Json {
  if (a === undefined || a === null) return b;
  if (b === null) return a;
  if (Array.isArray(a) && Array.isArray(b))
    return a.map((one, i) => merge(one as Json, (b[i] ?? null) as Json));
  if (!isMap(a) || !isMap(b)) return b;
  const out: Record<string, Json> = { ...a };
  for (const [name, v] of Object.entries(b)) out[name] = merge(out[name], v);
  return out;
}
