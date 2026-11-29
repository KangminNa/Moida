import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, type TestUser } from '../../../testing/api-client';
import { CommunitySite } from '../../../testing/community-site';
import { OutboxWorker, SystemActor } from '../../platform';
import { FunctionCallService } from './function-call.service';

// 앱 함수 (docs/앱함수.md, 원칙 11). 함수 칸 대신 받은 호출을 적고 이름마다 정한 일을 하는 테스트용 HTTP 서버를 끼운다
// (실제 Deno로 도는 시험은 apps/functions). 서버가 정하는 것: 무엇을 누구로 부르는가 · 공개한 버전의 함수만 · 비밀값은 선언한 것만 칸에 ·
// 호출 토큰은 그 앱 · 그 호출에만 · 기록에 값 · 비밀값이 없다. 보는 사람별: 방문자 · 회원 · 관리자 · 호출 토큰

type Json = Record<string, unknown>;

let api: ApiClient;
let owner: TestUser;
let site: CommunitySite;
let ann: TestUser;
let runner: Server;
const calls: Json[] = [];
const mark = randomUUID().slice(0, 8);
const SECRET = 'sk_live_moida_test_value';

const MANIFEST = {
  members: true,
  tables: {
    orders: { columns: { total: 'int' }, read: 'owner', write: 'owner' },
    // 관리자만 쓰는 표 (포인트 장부): 회원의 호출은 못 쓰고, as: app 함수만 쓴다 (2026-11-29)
    points: { columns: { amount: 'int', member: 'text' }, read: 'member', write: 'admin' },
  },
  functions: {
    echo: { call: 'visitor' },
    mine: { call: 'member' },
    writer: { call: 'member', on: [] },
    nightly: { call: false, schedule: { every_minutes: 5 } },
    hook: { call: false, webhook: true },
    react: { call: false, on: ['orders.insert'] },
    boom: { call: 'admin' },
    grant: { call: 'member', as: 'app' },
    try_grant: { call: 'member' },
    mod: { call: 'member' },
  },
  outbound: ['api.toss.im'],
  secrets: ['PAY_KEY', 'UNUSED'],
  // 함수가 부를 수 있는 모듈 (moida.module, 2026-11-29): 적은 플러그인만
  modules: { email: {} },
};
const FILES = Object.fromEntries(
  Object.keys(MANIFEST.functions).map((name) => [
    `functions/${name}.ts`,
    `export default async () => '${name}';\n`,
  ]),
);

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

const admin = (path: string) => `/api/community/admin/${site.appId}${path}`;
const lastCall = (fn: string) => [...calls].reverse().find((c) => c.fn === fn) as Json;

/** 함수 칸 대신: 호출을 적고 이름마다 정한 일을 한다. writer는 받은 토큰으로 서버의 api/fn을 부른다 */
async function fakeRunner(body: Json): Promise<Json> {
  calls.push(body);
  const token = String(body.token);
  const call = (method: string, path: string, data?: object) =>
    fetch(`${api.baseUrl}/api/fn${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: data === undefined ? undefined : JSON.stringify(data),
    }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
  if (body.fn === 'writer') {
    const inserted = await call('POST', '/data/orders', { total: 7 });
    const listed = await call('GET', '/data/orders');
    const egress = await call('GET', '/egress');
    return { result: 'ok', output: { inserted, listed, egress }, error: null, log: '', ms: 5 };
  }
  if (body.fn === 'grant' || body.fn === 'try_grant') {
    const member = (body.member as { id?: string } | null)?.id ?? null;
    const wrote = await call('POST', '/data/points', { amount: 10, member });
    return { result: 'ok', output: { wrote, member }, error: null, log: '', ms: 4 };
  }
  if (body.fn === 'mod') {
    const { plugin, action, input } = body.input as { plugin: string; action: string; input: Json };
    const answer = await call('POST', `/modules/${plugin}/${action}`, input);
    return { result: 'ok', output: answer, error: null, log: '', ms: 2 };
  }
  if (body.fn === 'boom')
    return {
      result: 'error',
      output: null,
      error: '키가 틀려요',
      log: `찍은 로그 (비밀은 함수 칸이 가린다)`,
      ms: 2,
    };
  return {
    result: 'ok',
    output: { fn: body.fn, input: body.input, member: body.member, trigger: body.trigger },
    error: null,
    log: `${body.fn} 로그`,
    ms: 3,
  };
}

before(async () => {
  runner = createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => {
      void fakeRunner(JSON.parse(raw) as Json).then((answer) => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(answer));
      });
    });
  });
  await new Promise<void>((r) => runner.listen(0, '127.0.0.1', () => r()));
  process.env.MOIDA_FUNCTIONS_URL = `http://127.0.0.1:${(runner.address() as AddressInfo).port}`;
  api = await ApiClient.start();
  owner = await api.signIn();
  site = await CommunitySite.openPage(api, owner, `fn-${mark}`, { members: true });
  await site.deploy(owner, MANIFEST, 201, { files: FILES });
  ann = await site.member('ann_caller', '앤콜');
});
after(async () => {
  await api.close();
  runner.close();
});

describe('함수 선언과 관리', () => {
  test('보이는 버전의 함수 · 계기 · 나갈 주소 · 비밀 이름이 함수 탭에 보인다 (관리자만)', async () => {
    const tab = ok(await api.get(admin('/functions'), owner));
    const names = (tab.functions as Json[]).map((f) => f.name).sort();
    assert.deepEqual(names, Object.keys(MANIFEST.functions).sort());
    const nightly = (tab.functions as Json[]).find((f) => f.name === 'nightly') as Json;
    assert.ok(nightly.nextRunAt, '스케줄 함수는 다음 때가 있다');
    assert.deepEqual(tab.outbound, ['api.toss.im']);
    assert.deepEqual(
      (tab.secrets as Json[]).map((s) => [s.name, s.hasSecret]),
      [
        ['PAY_KEY', false],
        ['UNUSED', false],
      ],
    );
    assert.equal((await api.get(admin('/functions'))).status, 403);
    assert.equal((await site.at(admin('/functions'), { as: ann })).status, 404);
  });

  test('함수 파일이 없거나 선언이 틀린 버전은 쌓이지 않는다', async () => {
    const missing = await site.deploy(owner, MANIFEST, 422, { files: {} });
    assert.match(String(missing.text), /함수 echo의 코드가 없어요/);
    await site.deploy(owner, { ...MANIFEST, outbound: ['*.toss.im'] }, 422, { files: FILES });
  });

  test('비밀값은 관리자만 넣고, 선언한 이름만 받고, 어디에도 값이 보이지 않는다', async () => {
    const put = (name: string, as?: TestUser) =>
      api.request('PUT', admin(`/secrets/${name}`), as, { value: SECRET });
    assert.equal((await put('PAY_KEY')).status, 403);
    assert.equal((await put('NOT_DECLARED', owner)).status, 422);
    assert.equal((await put('PAY_KEY', owner)).status, 204);
    const tab = await api.get(admin('/functions'), owner);
    assert.equal(tab.text.includes(SECRET), false);
    const pay = (ok(tab).secrets as Json[]).find((s) => s.name === 'PAY_KEY') as Json;
    assert.equal(pay.hasSecret, true);
  });
});

describe('앱 화면에서 부르기', () => {
  test('방문자는 call: visitor 함수만, 회원은 member 함수까지. 칸에는 선언한 비밀 · outbound · 코드가 간다', async () => {
    const visitor = ok(await site.at('/api/community/fn/echo', { method: 'POST', body: { n: 1 } }));
    assert.equal(visitor.result, 'ok');
    assert.deepEqual((visitor.output as Json).input, { n: 1 });
    const sent = lastCall('echo');
    assert.equal(sent.member, null);
    assert.deepEqual(sent.secrets, { PAY_KEY: SECRET });
    assert.deepEqual(sent.outbound, ['api.toss.im']);
    assert.equal(sent.file, 'functions/echo.ts');
    assert.ok(Object.keys(sent.code as Json).includes('functions/echo.ts'));
    assert.equal(
      (await site.at('/api/community/fn/mine', { method: 'POST', body: {} })).status,
      404,
    );
    assert.equal(
      (await site.at('/api/community/fn/nightly', { method: 'POST', body: {} })).status,
      404,
    );
    const member = ok(await site.write(ann, 'POST', '/api/community/fn/mine', { a: 1 }));
    assert.equal(member.result, 'ok');
    assert.ok((lastCall('mine').member as Json).id, '회원이 부르면 그 회원으로');
    // 기본 도메인에서는 없는 주소 (앱 도메인에서만)
    assert.equal((await api.request('POST', '/api/community/fn/echo', undefined, {})).status, 404);
  });

  test('호출 토큰은 그 앱의 데이터 · 나갈 주소에만 닿고, 회원의 호출은 그 회원의 줄로 쓴다', async () => {
    const answer = ok(await site.write(ann, 'POST', '/api/community/fn/writer', {}));
    const out = answer.output as Json;
    assert.equal((out.inserted as Json).status, 201);
    assert.equal(((out.inserted as Json).body as Json).mine, true);
    assert.equal(((out.listed as Json).body as { rows: Json[] }).rows.length, 1);
    assert.deepEqual((out.egress as Json).body, { outbound: ['api.toss.im'] });
    const token = String(lastCall('writer').token);
    // 토큰은 다른 주소 · 관리 API에서 요청자가 되지 않고, 틀리면 401
    assert.equal(
      (
        await api.request('GET', admin('/functions'), undefined, undefined, {
          authorization: `Bearer ${token}`,
        })
      ).status,
      403,
    );
    const bad = await fetch(`${api.baseUrl}/api/fn/egress`, {
      headers: { authorization: `Bearer ${token.slice(0, -4)}AAAA` },
    });
    assert.equal(bad.status, 401);
    assert.equal((await api.get('/api/fn/data/orders')).status, 401);
    // 코드 파일은 그 앱의 지금 코드에 든 해시만
    const hash = String((lastCall('writer').code as Json)['functions/writer.ts']);
    const file = await fetch(`${api.baseUrl}/api/fn/files/${hash}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(file.status, 200);
    assert.match(await file.text(), /writer/);
    const other = await fetch(`${api.baseUrl}/api/fn/files/${'0'.repeat(64)}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(other.status, 404);
  });

  test('as: app 함수는 회원이 불러도 앱 권한으로 관리자 전용 표에 쓰고, 부른 회원은 moida.member로 안다', async () => {
    const granted = ok(await site.write(ann, 'POST', '/api/community/fn/grant', {}));
    const out = granted.output as Json;
    assert.equal((out.wrote as Json).status, 201, JSON.stringify(out.wrote));
    assert.ok(out.member, '부른 회원의 id가 함수에 간다');
    assert.equal(lastCall('grant').member !== null, true);
    assert.equal((lastCall('grant').trigger as Json).kind, 'call');
    // as가 없는 회원 함수는 그 회원으로 돌아 관리자 전용 표에 쓰지 못한다
    const denied = ok(await site.write(ann, 'POST', '/api/community/fn/try_grant', {}));
    assert.notEqual(((denied.output as Json).wrote as Json).status, 201);
    // 방문자는 as: app 함수를 부를 수 없다 (call: member)
    assert.equal(
      (await site.at('/api/community/fn/grant', { method: 'POST', body: {} })).status,
      404,
    );
  });

  test('as: app은 call: member 함수에만 (방문자 · 화면에서 안 부르는 함수는 422)', async () => {
    for (const call of ['visitor', false]) {
      const wrong = {
        ...MANIFEST,
        functions: { ...MANIFEST.functions, open: { call, as: 'app' } },
      };
      const res = await site.deploy(owner, wrong, 422, {
        files: { ...FILES, 'functions/open.ts': 'export default () => 1;\n' },
      });
      assert.match(JSON.parse(String(res.text)).message, /as는 "app"만, call: member/);
    }
  });

  test('공개하지 않은(확인 대기) 버전의 함수는 돌지 않는다', async () => {
    const later = {
      ...MANIFEST,
      functions: { ...MANIFEST.functions, later: { call: 'visitor' } },
    };
    await site.deploy(owner, later, 201, {
      files: { ...FILES, 'functions/later.ts': 'export default () => 1;\n' },
      show: false,
    });
    while ((await api.service(OutboxWorker).tick()) > 0);
    assert.equal(
      (await site.at('/api/community/fn/later', { method: 'POST', body: {} })).status,
      404,
    );
  });
});

describe('스케줄 · 데이터 이벤트 · 웹훅 · 기록', () => {
  test('스케줄 함수는 때가 되면 앱 자신으로 돈다', async () => {
    const future = new Date(Date.now() + 10 * 60_000);
    const ran = await api.service(FunctionCallService).runDue(new SystemActor(), future);
    assert.ok(ran >= 1);
    const sent = lastCall('nightly');
    assert.equal((sent.trigger as Json).kind, 'schedule');
    assert.equal(sent.member, null);
  });

  test('회원이 줄을 넣으면 그 바뀜을 듣는 함수가 돈다 (함수의 쓰기는 이벤트를 남기지 않는다)', async () => {
    const before = calls.filter((c) => c.fn === 'react').length;
    ok(await site.write(ann, 'POST', '/api/community/data/orders', { total: 3 }), 201);
    while ((await api.service(OutboxWorker).tick()) > 0);
    const sent = lastCall('react');
    assert.equal(calls.filter((c) => c.fn === 'react').length, before + 1);
    assert.deepEqual(
      [(sent.trigger as Json).kind, (sent.input as Json).table, (sent.input as Json).op],
      ['event', 'orders', 'insert'],
    );
  });

  test('웹훅은 webhook 함수만, 본문을 바이트 그대로 넘긴다', async () => {
    const raw = '{"amount":1000, "sig":"abc"}';
    const res = await fetch(`${api.baseUrl}/api/fn-hooks/${site.appId}/hook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-signature': 'v1=abc', cookie: 'a=b' },
      body: raw,
    });
    assert.equal(res.status, 200, await res.clone().text());
    const input = lastCall('hook').input as { body: string; headers: Json; method: string };
    assert.equal(input.body, raw);
    assert.equal(input.headers['x-signature'], 'v1=abc');
    assert.equal('cookie' in input.headers, false);
    const notHook = await fetch(`${api.baseUrl}/api/fn-hooks/${site.appId}/echo`, {
      method: 'POST',
      body: '{}',
    });
    assert.equal(notHook.status, 404);
  });

  test('관리자의 시험 호출과 호출 기록: 값 · 입력 · 비밀값은 남기지 않는다', async () => {
    const boom = ok(await api.request('POST', admin('/functions/boom/run'), owner, { pin: 1234 }));
    assert.deepEqual([boom.result, boom.error], ['error', '키가 틀려요']);
    assert.equal(
      (await api.request('POST', admin('/functions/boom/run'), undefined, {})).status,
      403,
    );
    const tab = await api.get(admin('/functions'), owner);
    const recent = ok(tab).calls as Json[];
    const logged = recent.find((c) => c.fn === 'boom') as Json;
    assert.deepEqual(
      [logged.trigger, logged.result, logged.error],
      ['admin', 'error', '키가 틀려요'],
    );
    assert.ok(recent.some((c) => c.trigger === 'schedule'));
    assert.ok(recent.some((c) => c.trigger === 'webhook'));
    assert.equal(tab.text.includes(SECRET), false);
    assert.equal(tab.text.includes('1234'), false, '입력은 기록하지 않는다');
  });

  test('함수 칸에 닿지 못하면 refused로 기록한다 (서버에서 코드를 돌리는 길은 없다)', async () => {
    const saved = process.env.MOIDA_FUNCTIONS_URL;
    process.env.MOIDA_FUNCTIONS_URL = 'http://127.0.0.1:9';
    try {
      const answer = ok(await site.at('/api/community/fn/echo', { method: 'POST', body: {} }));
      assert.equal(answer.result, 'refused');
    } finally {
      process.env.MOIDA_FUNCTIONS_URL = saved;
    }
  });
});

describe('모듈 부르기 (moida.module, 2026-11-29)', () => {
  const callModule = async (plugin: string, action: string, input: Json = {}) =>
    ok(await site.write(ann, 'POST', '/api/community/fn/mod', { plugin, action, input }))
      .output as { status: number; body: Json };
  const subscribe = { address: 'reader@example.com', agree: true };

  test('선언하고 켜진 플러그인의 방문자 동작만 부른 앱으로 돈다. 끈 플러그인 · 관리 동작 · 선언하지 않은 모듈은 404', async () => {
    // 끈 플러그인은 동작이 없는 것과 같다
    const off = await callModule('email', 'subscribe', subscribe);
    assert.equal(off.status, 404, JSON.stringify(off.body));
    assert.match(String(off.body.message), /없는 모듈 동작이에요/);
    ok(await api.request('POST', '/api/plugins/email/enable', owner));
    try {
      // 켜면 플러그인의 동작에 닿는다 (SMTP를 정하지 않아 구독은 닫혀 있다: 문지기가 아니라 동작의 답)
      const reached = await callModule('email', 'subscribe', subscribe);
      assert.equal(reached.status, 404, JSON.stringify(reached.body));
      assert.match(String(reached.body.message), /메일 구독을 받지 않아요/);
      // 관리 동작(방문자가 못 부르는 것)은 없는 것과 같다 (원칙 7: 여러 사람에게 보내기는 관리자 승인)
      for (const action of ['removeSubscriber', 'startSend', 'overview']) {
        const admin = await callModule('email', action, { id: randomUUID() });
        assert.equal(admin.status, 404, `${action} ${JSON.stringify(admin.body)}`);
        assert.match(String(admin.body.message), /없는 모듈 동작이에요/);
      }
      // 선언하지 않은 모듈은 켜져 있어도 404
      const undeclared = await callModule('map', 'search', { q: '카페' });
      assert.equal(undeclared.status, 404);
      assert.match(String(undeclared.body.message), /선언하지 않은 모듈이에요: map/);
      // 이름 모양이 틀리면 400
      assert.equal((await callModule('Email', 'subscribe', subscribe)).status, 400);
    } finally {
      ok(await api.request('POST', '/api/plugins/email/disable', owner));
    }
  });

  test('호출 토큰이 없거나 틀리면 401 (앱 화면 · 관리자 쿠키로는 부르지 못한다)', async () => {
    assert.equal(
      (await api.request('POST', '/api/fn/modules/email/subscribe', undefined, subscribe)).status,
      401,
    );
    assert.equal(
      (await api.request('POST', '/api/fn/modules/email/subscribe', owner, subscribe)).status,
      401,
    );
  });
});
