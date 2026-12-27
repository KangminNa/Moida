import { createHash } from 'node:crypto';
import type { Field } from '../site/api-shape';
import { isMap, type Json } from '../site/site-call';

// 목록 하나에서 줄과 그 줄의 번호를 뽑는다 (docs/허브.md 8p장). 번호는 해시로만 남긴다: 파일에 사이트의 값이 남지 않게

export interface Row {
  /** 번호의 해시 */
  readonly mark: string;
  readonly row: Json;
}

const markOf = (value: string | number) =>
  createHash('sha256')
    .update(`${typeof value}:${value}`)
    .digest('base64url')
    .slice(0, 22);

/** 새것을 가리는 데 쓸 수 있는 칸인가: 목록 하나의 줄마다 있는 글 · 숫자 */
export function keyable({ at, type }: Field): boolean {
  return (
    at.split('[]').length === 2 && !at.endsWith('[]') && (type === 'text' || type === 'number')
  );
}

/** 답의 줄들. at은 data.items[].id처럼 적는다. 번호가 없는 줄은 빼고, 같은 번호는 하나로. 줄은 있는데 번호가 하나도 없으면 null */
export function rowsOf(answer: Json, at: string): Row[] | null {
  const [head = '', tail = ''] = at.split('[]');
  const found = walk(answer, head);
  const list = Array.isArray(found) ? (found as Json[]) : [];
  const out = new Map<string, Row>();
  for (const row of list) {
    const value = walk(row, tail);
    if ((typeof value !== 'string' && typeof value !== 'number') || value === '') continue;
    const mark = markOf(value);
    if (!out.has(mark)) out.set(mark, { mark, row });
  }
  return list.length > 0 && out.size === 0 ? null : [...out.values()];
}

function walk(value: Json, path: string): Json {
  let now = value;
  for (const step of path.split('.').filter(Boolean)) {
    if (!isMap(now)) return null;
    now = (now[step] ?? null) as Json;
  }
  return now;
}
