import type { Hunt } from './api-learn';
import type { PageSpot, Ready } from './api-plan';

// 페이지 안에서 도는 함수들 (docs/허브.md 8o장). 글로 바꿔 Chrome에 넘기므로 바깥의 것을 쓰지 않는다.
// 로그인 값은 여기서만 읽고 요청의 머리말에 붙인다: 앱으로 돌려주지 않는다

export interface PageReply {
  readonly status: number;
  readonly text: string;
  readonly json: boolean;
  /** 찾지 못한 자리의 번호 */
  readonly lost?: number;
  readonly failed?: string;
}

/** 자리의 값들을 읽는 함수. callInPage와 huntInPage가 함께 쓴다 */
const READ_SPOT = `(spot) => {
  const docs = [document];
  for (const f of document.querySelectorAll('iframe,frame')) {
    try { if (f.contentDocument) docs.push(f.contentDocument); } catch {}
  }
  const first = (css, name, of) => {
    for (const d of docs)
      for (const e of d.querySelectorAll(css))
        if ((e.getAttribute('name') || e.id) === name && of(e)) return of(e);
    return null;
  };
  if (spot.from === 'meta') return first('meta', spot.name, (e) => e.content);
  if (spot.from === 'input') return first('input', spot.name, (e) => e.value);
  if (spot.from === 'cookie') {
    for (const one of document.cookie.split('; ')) {
      const i = one.indexOf('=');
      if (one.slice(0, i) === spot.name) {
        try { return decodeURIComponent(one.slice(i + 1)); } catch { return one.slice(i + 1); }
      }
    }
    return null;
  }
  let raw = null;
  try { raw = (spot.from === 'local' ? localStorage : sessionStorage).getItem(spot.name); } catch {}
  if (raw === null || spot.part === undefined) return raw;
  try {
    let v = JSON.parse(raw);
    for (const step of spot.part) v = v[step];
    return typeof v === 'string' || typeof v === 'number' ? String(v) : null;
  } catch { return null; }
}`;

/** 요청 하나를 이 페이지에서 보낸다. 쿠키는 Chrome이 붙인다 */
export function callInPage(
  ready: Ready,
  holes: readonly PageSpot[],
  ms: number,
  max: number,
): string {
  return `(async () => {
  const ready = ${JSON.stringify(ready)}, holes = ${JSON.stringify(holes)};
  const read = ${READ_SPOT};
  const values = [];
  for (let i = 0; i < holes.length; i++) {
    const v = read(holes[i]);
    if (!v) return { status: 0, text: '', json: false, lost: i };
    values.push((holes[i].before || '') + v);
  }
  const put = (s, as) => s.replace(/__moida_(\\d+)__/g, (_, i) => as(values[i]));
  const headers = {};
  for (const [k, v] of Object.entries(ready.headers)) headers[k] = put(v, (x) => x);
  const type = headers['content-type'] || '';
  const inBody = type.includes('json') ? (x) => JSON.stringify(x).slice(1, -1) : encodeURIComponent;
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), ${ms});
  try {
    const res = await fetch(put(ready.url, encodeURIComponent), {
      method: ready.method, headers, credentials: 'include', signal: stop.signal, cache: 'no-store',
      ...(ready.body === null ? {} : { body: put(ready.body, inBody) }),
    });
    const text = await res.text();
    if (text.length > ${max}) return { status: res.status, text: '', json: false, failed: 'large' };
    let json = true;
    try { JSON.parse(text); } catch { json = false; }
    return { status: res.status, text: json ? text : '', json };
  } catch (e) {
    return { status: 0, text: '', json: false, failed: String(e && e.name) };
  } finally { clearTimeout(timer); }
})()`;
}

/**
 * 값이 페이지의 어디에 있는지 찾는다. 자리만 돌려준다.
 * 값이 그사이 새로 바뀌었으면 이름이 같은 자리를 고른다
 */
export function huntInPage(hunts: readonly Hunt[]): string {
  return `(() => {
  const read = ${READ_SPOT};
  const spots = [];
  const docs = [document];
  for (const f of document.querySelectorAll('iframe,frame')) {
    try { if (f.contentDocument) docs.push(f.contentDocument); } catch {}
  }
  for (const d of docs) {
    for (const e of d.querySelectorAll('meta[name][content]')) spots.push({ from: 'meta', name: e.name });
    for (const e of d.querySelectorAll('input[type=hidden]'))
      if (e.name || e.id) spots.push({ from: 'input', name: e.name || e.id });
  }
  for (const one of document.cookie.split('; ')) if (one) spots.push({ from: 'cookie', name: one.split('=')[0] });
  const walk = (from, name, v, part, depth) => {
    if (depth > 4 || spots.length > 2000) return;
    if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v).slice(0, 100)) walk(from, name, x, [...part, k], depth + 1);
    } else if (part.length) spots.push({ from, name, part });
  };
  for (const from of ['local', 'session']) {
    try {
      const store = from === 'local' ? localStorage : sessionStorage;
      for (let i = 0; i < store.length && i < 200; i++) {
        const name = store.key(i);
        spots.push({ from, name });
        try { walk(from, name, JSON.parse(store.getItem(name)), [], 0); } catch {}
      }
    } catch {}
  }
  const plain = (s) => String(s).toLowerCase().replace(/^x-/, '').replace(/[^a-z]/g, '');
  return ${JSON.stringify(hunts)}.map(({ name, value }) => {
    const [, before = '', bare] = /^((?:Bearer|Token|JWT|Basic) )?([^]*)$/i.exec(value);
    if (bare.length >= 6)
      for (const s of spots) if (read(s) === bare) return before ? { ...s, before } : s;
    const named = spots.filter((s) => {
      const v = read(s);
      return plain(s.name) === plain(name) && v && Math.abs(v.length - bare.length) <= 4;
    });
    return named.length === 1 ? (before ? { ...named[0], before } : named[0]) : null;
  });
})()`;
}
