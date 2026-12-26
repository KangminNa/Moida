// 사이트의 페이지가 자기 서버와 주고받은 요청 하나 (docs/허브.md 8o장)

export type Json =
  | null
  | boolean
  | number
  | string
  | readonly Json[]
  | { readonly [key: string]: Json };
export type JsonMap = { readonly [key: string]: Json };

export interface SiteCall {
  readonly method: string;
  readonly url: string;
  /** 페이지의 코드가 붙인 머리말 (쿠키는 Chrome이 따로 붙이고 여기 없다) */
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string | null;
  /** JSON이 아니면 null */
  readonly answer: Json;
  readonly at: number;
}

export function isMap(v: unknown): v is JsonMap {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** 보낸 본문: JSON이나 폼. 둘 다 아니면 null */
export function readBody(body: string | null): { kind: 'json' | 'form'; value: Json } | null {
  if (!body) return null;
  try {
    const value = JSON.parse(body) as Json;
    if (value !== null && typeof value === 'object') return { kind: 'json', value };
  } catch {
    // JSON이 아니다
  }
  if (!/^[^=&\s{}<>]+=[^&\s]*(&[^=&\s]+=[^&\s]*)*$/.test(body)) return null;
  const pairs = [...new URLSearchParams(body)];
  // 같은 이름이 두 번이면 다시 만들 수 없다
  if (new Set(pairs.map(([k]) => k)).size !== pairs.length) return null;
  return { kind: 'form', value: Object.fromEntries(pairs) };
}
