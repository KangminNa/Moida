import { QA_PLACES } from './qa-places';

// 앱 QA의 moida.js (2026-11-29, docs/스토어.md 16장). 진짜 moida.js(웹 _blog/moida-client.ts)와 같은 이름 · 모양으로,
// 서버 대신 QA 사이트(QaSite)의 /_qa/api/…를 부른다: 데이터는 러너 메모리의 QaStore가 서버와 같은 규칙으로 답하고,
// 회원은 테스트 회원 A · B (기능의 as 순서로 바뀐다). moida.login()은 A로 들어온다. 지도 · 플러그인 · 커뮤니티는 빈 답이고,
// 지도 · 플러그인을 부른 것은 QA 사이트에 남긴다 (QaOutside: "테스트용 응답으로 확인"). 장소 부품은 QA_PLACES
export const QA_LIBRARY = `(() => {
  const API = '/_qa/api';
  const fail = (message, status, code) => Object.assign(new Error(message), { status, code });
  async function call(method, path, body) {
    const res = await fetch(API + path, {
      method,
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (res.status === 204) return null;
    const data = await res.json().catch(() => null);
    if (!res.ok) throw fail((data && data.message) || '요청하지 못했어요', res.status, data && data.code);
    return data;
  }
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
  async function fn(name, input) {
    const answer = await call('POST', '/fn/' + encodeURIComponent(name), input === undefined ? {} : input);
    if (!answer || answer.result !== 'ok')
      throw fail((answer && answer.error) || '함수가 실패했어요', 0, answer ? answer.result : 'error');
    return answer.output;
  }
  const page = (() => {
    try {
      const block = document.getElementById('moida-data');
      return block ? JSON.parse(block.textContent || 'null') : null;
    } catch {
      return null;
    }
  })();
  const empty = async () => ({});
  const stub = (kind, name) => {
    call('POST', '/stub', { kind, name: String(name) }).catch(() => {});
  };
  window.moida = {
    open: true,
    page,
    data: async () => ({ posts: [], more: false }),
    me: () => call('GET', '/me'),
    login: async () => {
      await call('POST', '/login');
      location.reload();
    },
    join: async () => {
      await call('POST', '/login');
      location.reload();
    },
    logout: async () => {
      await call('POST', '/logout');
    },
    from,
    fn,
    community: {
      topics: async () => ({ topics: [], more: false }),
      topic: async () => null,
      write: empty, edit: empty, remove: empty, comment: empty, removeComment: empty, report: empty,
    },
    // 지도 · 플러그인은 테스트용 답이다: 부른 것을 QA 사이트에 남겨 "배포 뒤 확인할 것"이 된다.
    // 지도는 그리지 않고 핀만 단추로 둔다 (aria-label "지도 핀: <이름>", 누르면 onSelect): 핀으로 고르기를 기능에서 누를 수 있다.
    // 어느 장소에 핀이 꽂히는지는 QA 사이트가 진짜와 같은 규칙으로 정한다 (좌표 · 주소, 기능의 map.missing)
    map: {
      provider: 'qa',
      create: async (at, options) => {
        const box = typeof at === 'string' ? document.querySelector(at) : at;
        const onSelect = options && options.onSelect;
        let list = (options && options.places) || [];
        let pins = [];
        const draw = async (name) => {
          const answer = await call('POST', '/map', { name, places: list.map((p) => ({ name: p && p.name, lat: p && p.lat, lng: p && p.lng, address: p && p.address })) });
          pins = (answer && answer.pinned) || [];
          if (!box) return;
          box.replaceChildren();
          for (const i of pins) {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'moida-qa-pin';
            b.textContent = String(i + 1);
            b.setAttribute('aria-label', '지도 핀: ' + String((list[i] && list[i].name) || i + 1));
            b.addEventListener('click', () => onSelect && onSelect(i, list[i]));
            box.append(b);
          }
        };
        await draw('create');
        return {
          provider: 'qa', map: null, sdk: null,
          select: (i) => pins.includes(i),
          update: async (p) => ((list = p || []), await draw('update'), pins.length),
          pinned: () => pins.slice(),
        };
      },
      search: async () => (stub('map', 'search'), []),
      geocode: async () => (stub('map', 'geocode'), []),
      reverse: async () => (stub('map', 'reverse'), null),
    },
    plugin: (name) => async () => (stub('plugin', name), {}),
  };
${QA_PLACES}
})();
`;
