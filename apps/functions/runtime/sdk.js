// 앱 함수의 moida 모듈 (docs/앱함수.md 4장). 함수 칸의 Deno 안에서 돈다: 함수 파일은 `import { moida } from 'moida'`로
// 싣거나 `export default async (input, moida) => …`의 두 번째 값으로 받는다. 앱 화면의 moida.js와 같은 모양을 쓴다.
//   moida.trigger                    이번 호출의 계기 { kind: 'call' | 'schedule' | 'event' | 'webhook' | 'admin', … }
//   moida.member                     부른 회원 { id } (회원이 화면에서 불렀을 때만, 아니면 null)
//   moida.secret('이름')              관리자가 콘솔에서 넣은 비밀값 (moida.json의 secrets에 적은 이름만)
//   moida.log(…)                     호출 기록에 남는 로그 (console.log도 같다, 4KB까지)
//   moida.from('표') · moida.db.from('표')   그 앱의 데이터: select().eq().order().limit() → { rows, more }, insert · update · delete
//   moida.module('이름').동작(값)       앱이 붙인 모듈 (moida.json의 modules)
// 서버에는 이번 호출에만 통하는 짧은 토큰으로 닿는다. 회원이 부른 호출은 그 회원의 권한, 나머지는 그 앱의 권한이다

let job = null;
let secrets = {};

/** run.js가 호출마다 한 번 부른다 */
export function begin(raw) {
  secrets = Object.assign(Object.create(null), raw.secrets || {});
  job = Object.freeze({
    server: String(raw.server),
    token: String(raw.token),
    trigger: Object.freeze(raw.trigger || { kind: 'call' }),
    member: raw.member ? Object.freeze({ id: String(raw.member.id) }) : null,
  });
}

function fail(message, status, code) {
  return Object.assign(new Error(message), { status, code });
}

async function call(method, path, body) {
  if (!job) throw fail('함수 칸 밖에서는 쓸 수 없어요', 0, 'closed');
  const headers = { authorization: `Bearer ${job.token}` };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(`${job.server}/api/fn${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => null);
  if (!res.ok)
    throw fail((data && data.message) || '요청하지 못했어요', res.status, data && data.code);
  return data;
}

function from(table) {
  const at = `/data/${encodeURIComponent(table)}`;
  const filters = [];
  let order = null;
  let limit = null;
  let offset = null;
  const run = () => {
    const params = new URLSearchParams();
    for (const [column, op, value] of filters) params.append(column, `${op}.${value}`);
    if (order) params.set('order', order);
    if (limit !== null) params.set('limit', String(limit));
    if (offset !== null) params.set('offset', String(offset));
    const query = params.toString();
    return call('GET', at + (query ? `?${query}` : ''));
  };
  const query = {
    select: () => query,
    mine: () => (filters.push(['owner', 'eq', 'me']), query),
    order: (column, direction) => {
      order = `${column}.${direction === 'asc' ? 'asc' : 'desc'}`;
      return query;
    },
    limit: (n) => {
      limit = n;
      return query;
    },
    offset: (n) => {
      offset = n;
      return query;
    },
    // 앱 화면의 moida.js와 같이 await로 바로 읽는다 (일부러 then을 둔다)
    // biome-ignore lint/suspicious/noThenProperty: 쿼리를 await하면 읽기가 돈다
    then: (resolve, reject) => run().then(resolve, reject),
    insert: (values) => call('POST', at, values),
    update: (id, values) => call('PATCH', `${at}/${encodeURIComponent(id)}`, values),
    delete: (id) => call('DELETE', `${at}/${encodeURIComponent(id)}`),
  };
  for (const op of ['eq', 'neq', 'gt', 'gte', 'lt', 'lte'])
    query[op] = (column, value) => (filters.push([column, op, value]), query);
  return query;
}

function module(name) {
  return new Proxy(
    {},
    {
      get: (_target, action) =>
        typeof action === 'string'
          ? (args) =>
              call(
                'POST',
                `/modules/${encodeURIComponent(name)}/${encodeURIComponent(action)}`,
                args ?? {},
              )
          : undefined,
    },
  );
}

export const moida = Object.freeze({
  get trigger() {
    return job ? job.trigger : null;
  },
  get member() {
    return job ? job.member : null;
  },
  secret(name) {
    if (!(name in secrets))
      throw fail(
        `비밀 ${name}이 없어요 (moida.json의 secrets에 적고 콘솔에서 값을 넣어요)`,
        0,
        'secret',
      );
    return secrets[name];
  },
  log: (...args) => console.log(...args),
  from,
  db: Object.freeze({ from }),
  module,
});

export default moida;
