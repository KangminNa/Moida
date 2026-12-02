import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, type TestUser } from '../../../testing/api-client';
import { CommunitySite } from '../../../testing/community-site';
import { Database, DomainEvent, OutboxWorker } from '../../platform';
import { AppFunctionsShownHandler } from '../function/app-function.handler';
import { AppTablesHandler } from './app-tables.handler';

// 보이는 버전이 바뀐 사건(blog.app_code.shown)의 순서 (2026-11-29). 같은 앱의 사건이 늦게 · 거꾸로 · 두 번 와도
// 표와 함수 묶음은 마지막으로 보인 버전을 따른다. 버전 번호(seq)가 아니라 보인 순서(order)로 가린다:
// 앞 버전으로 되돌리기도 새 보이기다 (작은 seq가 나중 일이다)

type Json = Record<string, unknown>;

let api: ApiClient;
let owner: TestUser;
let site: CommunitySite;
const mark = randomUUID().slice(0, 8);

const T1 = { columns: { title: 'text' }, read: 'anyone', write: 'admin' };
const T2 = { columns: { note: 'text' }, read: 'anyone', write: 'admin' };
const V1 = { members: true, tables: { t1: T1 }, functions: { a: { call: 'admin' } } };
const V2 = {
  members: true,
  tables: { t1: T1, t2: T2 },
  functions: { a: { call: 'admin' }, b: { call: 'admin' } },
};
const fileOf = (name: string) => ({
  [`functions/${name}.ts`]: `export default () => '${name}';\n`,
});

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

const admin = (path: string) => `/api/community/admin/${site.appId}${path}`;

/** 열린 표의 이름 */
async function openTables(): Promise<string[]> {
  const { tables } = ok(await api.get(admin('/data'), owner)) as { tables: Json[] };
  return tables.filter((t) => t.open).map((t) => String(t.name));
}

/** 함수 묶음의 함수 이름 */
async function functionNames(): Promise<string[]> {
  const { functions } = ok(await api.get(admin('/functions'), owner)) as { functions: Json[] };
  return functions.map((f) => String(f.name)).sort();
}

/** 이 앱의 보인 사건들 (일어난 순서) */
async function shownEvents(): Promise<DomainEvent[]> {
  const rows = await api.service(Database).sql<
    { topic: string; space_id: string; payload: Record<string, unknown> }[]
  >`
    SELECT topic, space_id, payload FROM platform.outbox
    WHERE topic = 'blog.app_code.shown' AND payload->>'appId' = ${site.appId} ORDER BY id`;
  return rows.map((r) => DomainEvent.fromOutbox(r.topic, r.space_id, r.payload));
}

/** 사건 하나를 (다시) 받는다: 에이전트가 늦게 · 두 번 넘긴 것과 같다 */
async function deliver(event: DomainEvent): Promise<void> {
  await api.service(AppTablesHandler).handle(event);
  await api.service(AppFunctionsShownHandler).handle(event);
}

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  site = await CommunitySite.openPage(api, owner, `order-${mark}`, {
    members: true,
    tables: { t1: T1 },
  });
});
after(() => api.close());

describe('보인 순서', () => {
  test('앞 버전의 사건이 늦게 와도 마지막으로 보인 버전의 표 · 함수가 남는다', async () => {
    await site.deploy(owner, V1, 201, { files: fileOf('a') });
    await site.deploy(owner, V2, 201, { files: { ...fileOf('a'), ...fileOf('b') } });
    assert.deepEqual(await openTables(), ['t1', 't2']);
    assert.deepEqual(await functionNames(), ['a', 'b']);

    const events = await shownEvents();
    const older = events[events.length - 2] as DomainEvent;
    assert.equal(typeof older.data.order, 'number', '사건에 보인 순서가 실린다');
    await deliver(older);
    assert.deepEqual(await openTables(), ['t1', 't2'], '늦게 온 앞 사건이 새 표를 닫지 않는다');
    assert.deepEqual(await functionNames(), ['a', 'b']);
  });

  test('앞 버전으로 되돌리면 그 선언을 따르고(표는 닫히기만), 늦게 온 새 버전의 사건이 되살리지 않는다', async () => {
    const code = ok(await api.get(`/api/apps/${site.appId}/code`, owner));
    const versions = code.versions as Json[];
    const v1 = versions.find((v) => v.seq === Number(code.current) - 1) as Json;
    const apps = ok(await api.get('/api/apps', owner)).apps as Json[];
    const app = apps.find((a) => a.id === site.appId) as Json;
    const back = await api.request('POST', `/api/apps/${site.appId}/code/current`, owner, {
      version: app.version,
      seq: v1.seq,
    });
    assert.equal(back.status, 200, back.text);
    const worker = api.service(OutboxWorker);
    while ((await worker.tick()) > 0);
    assert.deepEqual(await openTables(), ['t1'], '되돌린 버전에 없는 표는 닫힌다');
    assert.deepEqual(await functionNames(), ['a'], '되돌린 버전의 함수만 남는다');

    const events = await shownEvents();
    const newer = events[events.length - 2] as DomainEvent;
    assert.equal(newer.data.seq, Number(code.current), '되돌리기 앞의 사건은 더 큰 버전 번호다');
    await deliver(newer);
    assert.deepEqual(await openTables(), ['t1'], '늦게 온 사건이 닫힌 표를 다시 열지 않는다');
    assert.deepEqual(await functionNames(), ['a']);

    const t2 = (ok(await api.get(admin('/data'), owner)).tables as Json[]).find(
      (t) => t.name === 't2',
    );
    assert.equal(t2?.open, false, '닫힌 표의 줄은 남는다 (지우는 DDL은 없다)');
  });

  test('보인 순서가 없는 옛 사건(배포 전에 쌓인 것)은 맞춘 적이 없는 앱에서만 받는다', async () => {
    const [first] = await shownEvents();
    const legacy = new DomainEvent(
      first?.name ?? 'blog.app_code.shown',
      1,
      first?.spaceId ?? '',
      Object.fromEntries(Object.entries(first?.data ?? {}).filter(([k]) => k !== 'order')),
    );
    await deliver(legacy);
    assert.deepEqual(await openTables(), ['t1']);
    assert.deepEqual(await functionNames(), ['a']);
  });
});
