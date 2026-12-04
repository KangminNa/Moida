import { type MapChoice, mapFor } from './map-config';
import { moidaMapScript } from './moida-map';
import { pluginClients } from './moida-plugins';
import { UI_ACCOUNT } from './moida-ui-account';
import { UI_BASE } from './moida-ui-base';
import { UI_PLACES } from './moida-ui-places';

// moida.js (앱 플랫폼, docs/스토어.md 12.4): 앱 코드가 Moida의 기능을 부르는 작은 스크립트. 앱은 <script src="_/moida.js">로 싣는다
// (앱 도메인에서는 /_/moida.js, 기본 도메인 · 미리 보기에서는 /<앱>/_/moida.js: <base> 덕에 같은 상대 주소다).
// 앱은 Moida의 주소 · 응답 모양을 직접 알지 않고 이 약속만 쓴다:
//   moida.open                         이 화면이 격리를 푼 화면인가 (그 앱의 도메인으로 연 공개 화면). 거짓이면 회원 · 데이터를 쓰지 못한다
//   moida.me()                         → { member: { nickname, loginId, … } | null }  (loginId: 스토어 계정의 아이디, 2026-11-26)
//   moida.login(돌아올 곳?) · moida.join(돌아올 곳?) · moida.logout()     가입 · 로그인은 Moida의 고정 화면이 한다 (비밀번호는 앱 코드를 거치지 않는다)
//   moida.from('표').select().eq('칸', 값).order('칸', 'desc').limit(10)   → { rows, more }  (조건: eq neq gt gte lt lte, 내 줄만: .mine())
//                                       격리된 화면(open 거짓)에서도 누구나 읽는 표(read anyone)는 읽는다: 공개하는 표는 공개한 줄만 (Moida 2 S5b)
//   moida.from('표').insert({…}) · .update(id, {…}) · .delete(id)
//   moida.upload(파일)                  → { hash, mime, size }: 그림 하나를 올리고 받은 값을 표의 file 칸에 넣는다 (회원, 그림을 받는 표가 있을 때만, S5 남은 일)
//   moida.fileUrl('표', 줄, '칸')        → 그 줄의 그림 주소 (공개한 줄의 file 칸만 보인다, 격리된 화면에서도)
//   moida.fn('함수', 입력?)            → 앱 함수의 결과 (moida.json의 functions, 함수 칸에서 돈다, docs/앱함수.md). 실패면 Error (code: 결과)
//   moida.community.topics(cursor?) · topic(id) · write({title, body}) · edit(id, {version, title, body}) · remove(id, version)
//                  · comment(topicId, body) · removeComment(id, version) · report({topicId | commentId, reason, note?})
//   moida.page                         이 화면 주소의 데이터 (화면에 실려 온 moida-data 블록, 없으면 null)
//   moida.data(주소?, 다음 쪽?)          → 그 주소의 데이터 (약속 moida: 2, 2026-12-02). '' 첫 화면 · 't/<글 id>'.
//                                       글 · 목록은 앱 표라 moida.from으로 읽는다 (Moida 2 S5c)
//   moida.map.provider · moida.map.create(자리, { places })   지도 (지도 플러그인, 약속은 moida-map.ts)
//   화면 부품 <moida-place-list> · <moida-map> · <moida-account> · <moida-rows> (moida-ui-*.ts, 2026-11-28)
//   켜진 플러그인이 붙이는 것 (목록 파일 client.file, moida-plugins.ts). 쓸 수 있는 것의 목록과 타입은 moida-catalog.ts (/_/moida.d.ts)
// 실패하면 Error를 던진다 (status · code가 붙는다). 쓰기 확인 값(CSRF)은 스크립트가 me에서 읽어 싣는다.
// 브라우저에서 그대로 도는 글자다: 빌드를 거치지 않는다

const SOURCE = String.raw`(() => {
  const OPEN = __OPEN__;
  // 공통 앱 도메인이면 이 앱의 주소 (서버에는 x-moida-app으로 알리고, 고정 화면은 /<앱>/_/…), 자기 도메인이면 null
  const APP = __APP__;
  const API = '/api/community';
  let csrf = null;
  const fail = (message, status, code) => Object.assign(new Error(message), { status, code });
  const closed = () => Promise.reject(fail('앱의 도메인에서 연 화면에서만 쓸 수 있어요', 0, 'closed'));
  const requestId = () => {
    const b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
    return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20)].join('-');
  };
  // base: 회원 · 커뮤니티 API, 플러그인 조각은 /api/p/<플러그인>/ (moida.plugin, 플러그인 API 0.17)
  async function call(method, path, body, base = API) {
    if (!OPEN) return closed();
    const headers = {};
    if (APP) headers['x-moida-app'] = APP;
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (method !== 'GET') {
      if (csrf === null) await me();
      if (csrf) headers['x-moida-csrf'] = csrf;
    }
    const res = await fetch(base + path, {
      method,
      headers,
      credentials: 'same-origin',
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (res.status === 204) return null;
    const data = await res.json().catch(() => null);
    if (!res.ok) throw fail((data && data.message) || '요청하지 못했어요', res.status, data && data.code);
    return data;
  }
  async function me() {
    if (!OPEN) return { member: null };
    const data = await call('GET', '/me');
    csrf = data.csrf || '';
    const member = data.member && Object.assign({}, data.member, { loginId: data.account && data.account.loginId });
    return { member };
  }
  const go = (screen, back) => {
    const to = back || location.pathname + location.search;
    location.href = (APP ? '/' + encodeURIComponent(APP) : '') + '/_/' + screen + '?return=' + encodeURIComponent(to);
  };
  function from(table) {
    const at = '/data/' + encodeURIComponent(table);
    const filters = [];
    let order = null;
    let limit = null;
    let offset = null;
    const run = () => {
      const params = new URLSearchParams();
      for (const [column, op, value] of filters) params.append(column, op + '.' + value);
      if (order) params.set('order', order);
      if (limit !== null) params.set('limit', String(limit));
      if (offset !== null) params.set('offset', String(offset));
      const query = params.toString();
      if (!OPEN) return publicRows(table, params);
      return call('GET', at + (query ? '?' + query : ''));
    };
    const query = {
      select: () => query,
      mine: () => (filters.push(['owner', 'eq', 'me']), query),
      order: (column, direction) => ((order = column + '.' + (direction === 'asc' ? 'asc' : 'desc')), query),
      limit: (n) => ((limit = n), query),
      offset: (n) => ((offset = n), query),
      then: (resolve, reject) => run().then(resolve, reject),
      insert: (values) => call('POST', at, values),
      update: (id, values) => call('PATCH', at + '/' + id, values),
      delete: (id) => call('DELETE', at + '/' + id),
    };
    for (const op of ['eq', 'neq', 'gt', 'gte', 'lt', 'lte'])
      query[op] = (column, value) => (filters.push([column, op, value]), query);
    return query;
  }
  const community = {
    topics: (cursor) => call('GET', '/topics' + (cursor ? '?cursor=' + encodeURIComponent(cursor) : '')),
    topic: (id) => call('GET', '/topics/' + id),
    write: (topic) => call('POST', '/topics', { requestId: requestId(), title: topic.title, body: topic.body }),
    edit: (id, topic) => call('PATCH', '/topics/' + id, topic),
    remove: (id, version) => call('DELETE', '/topics/' + id, { version }),
    comment: (topicId, body) => call('POST', '/topics/' + topicId + '/comments', { requestId: requestId(), body }),
    removeComment: (id, version) => call('DELETE', '/comments/' + id, { version }),
    report: (report) => call('POST', '/reports', report),
  };
  async function fn(name, input) {
    const answer = await call('POST', '/fn/' + encodeURIComponent(name), input === undefined ? {} : input);
    if (!answer || answer.result !== 'ok')
      throw fail((answer && answer.error) || '함수가 실패했어요', 0, answer ? answer.result : 'error');
    return answer.output;
  }
  // 화면에 실려 온 데이터. 앱의 주소 앞부분(base)도 여기서 안다
  const page = (() => {
    try {
      const block = document.getElementById('moida-data');
      return block ? JSON.parse(block.textContent || 'null') : null;
    } catch {
      return null;
    }
  })();
  // 격리된 화면의 읽기: 앱 주소 아래 /_/rows (로그인 없이, 누구나 읽는 표만)
  async function publicRows(table, params) {
    const base = page && typeof page.base === 'string' && page.base !== '/' ? page.base : '';
    params.set('table', table);
    const res = await fetch(base + '/_/rows?' + params, { credentials: 'omit' });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body) throw fail((body && body.message) || '읽지 못했어요', res.status, 'rows');
    return body;
  }
  // 그림 올리기: 본문은 파일 그대로 (형식은 서버가 파일 앞부분으로 다시 본다)
  async function upload(file) {
    if (!OPEN) return closed();
    if (csrf === null) await me();
    const headers = { 'content-type': file.type || 'application/octet-stream' };
    if (APP) headers['x-moida-app'] = APP;
    if (csrf) headers['x-moida-csrf'] = csrf;
    const res = await fetch(API + '/files', { method: 'POST', headers, credentials: 'same-origin', body: file });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body) throw fail((body && body.message) || '올리지 못했어요', res.status, body && body.code);
    return body;
  }
  function fileUrl(table, row, column) {
    const base = page && typeof page.base === 'string' && page.base !== '/' ? page.base : '';
    const id = row && typeof row === 'object' ? row.id : row;
    return base + '/_/file/' + [table, id, column].map((x) => encodeURIComponent(String(x))).join('/');
  }
  async function data(path, cursor) {
    const base = page && typeof page.base === 'string' && page.base !== '/' ? page.base : '';
    const params = new URLSearchParams({ path: String(path || '').replace(/^\/+/, '') });
    if (cursor) params.set('cursor', cursor);
    const res = await fetch(base + '/_/data?' + params, { credentials: 'omit' });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body) throw fail((body && body.message) || '읽지 못했어요', res.status, 'data');
    return body.redirect ? { redirect: body.redirect } : body.data;
  }
  window.moida = {
    open: OPEN,
    page,
    data,
    me,
    login: (back) => go('login', back),
    join: (back) => go('join', back),
    logout: async () => {
      await call('POST', '/logout');
      csrf = null;
    },
    from,
    upload,
    fileUrl,
    fn,
    community,
    // 플러그인 조각이 자기 API를 부르는 길 (moida-plugins.ts의 api 인자). 앱 코드는 moida.<모듈>을 쓴다
    plugin: (name) => (method, path, body) => call(method, path, body, '/api/p/' + name + '/'),
  };
})();
`;

/**
 * moida.js의 글자. open: 격리를 푼 화면에서 싣는가 (그 앱의 도메인 · 공통 앱 도메인, 미리 보기 아님).
 * app: 공통 앱 도메인이면 이 앱의 주소 (2026-11-27). 뒤에 지도(moida.map, 지도 플러그인: 격리된 화면이면 키가 필요 없는 OpenStreetMap),
 * 화면 부품, 켜진 플러그인의 조각(clients)을 차례로 붙인다. 앱이 모듈을 선언했으면(modules) 지도는 map을 적은 앱에만 (2026-11-28)
 */
function moidaScript(
  open: boolean,
  map: MapChoice,
  app: string | null,
  clients: readonly string[],
  withMap: boolean,
): string {
  const source = SOURCE.replace('__OPEN__', open ? 'true' : 'false').replace(
    '__APP__',
    JSON.stringify(app),
  );
  const ui = `(() => {${UI_BASE}${UI_PLACES}${UI_ACCOUNT}})();`;
  // 옛 이름(2026-11-28 전에 만든 앱 코드의 window.cairn)도 같은 것을 가리킨다
  const parts = [source, withMap ? moidaMapScript(map) : '', ui, ...clients];
  return [...parts, 'window.cairn = window.moida;'].join('\n');
}

/**
 * moida.js의 응답. 버전마다 바뀔 수 있어 오래 담아 두지 않는다.
 * modules: 앱이 moida.json에 선언한 모듈 (null: 선언하지 않은 옛 앱 · 모르는 앱이라 켜진 것 모두)
 */
export async function moidaAnswer(
  open: boolean,
  app: string | null = null,
  modules: readonly string[] | null = null,
): Promise<Response> {
  const withMap = modules === null || modules.includes('map');
  const script = moidaScript(open, await mapFor(open), app, await pluginClients(modules), withMap);
  return new Response(script, {
    status: 200,
    headers: {
      'Content-Type': 'text/javascript; charset=utf-8',
      'Cache-Control': open ? 'public, max-age=300' : 'no-store',
      'X-Content-Type-Options': 'nosniff',
      // 격리된 화면(출처 없는 문서)도 모듈로 읽을 수 있게
      'Access-Control-Allow-Origin': '*',
    },
  });
}
