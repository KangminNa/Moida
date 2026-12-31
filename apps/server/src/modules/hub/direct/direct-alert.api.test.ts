import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, type TestUser } from '../../../testing/api-client';
import { TestHub } from '../../../testing/hub-app';
import { type Computer, computer, sharePair } from '../../../testing/share-pair';
import { Database, type DeskUse, DeskUses } from '../../platform';

// 자리를 비운 사이의 휴대폰 알림 (docs/허브.md 5p-8): 앱이 알린 세션(direct.state)과 쉰 초(state.user_idle_s)로
// 알림 센터에 한 줄을 남긴다. 때를 정하는 표는 away.policy.test.ts가 본다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let pair: Awaited<ReturnType<typeof sharePair>>;
let api: ApiClient;
let owner: TestUser;
let mine: Computer;
let theirs: Computer;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

const name = (what: string) => `${what}-${randomUUID().slice(0, 8)}`;
const item = (session: string, state: string, more: Json = {}): Json => ({
  tool: 'claude_code',
  session,
  folder: 'shop-api',
  state,
  at: new Date().toISOString(),
  ...more,
});
const say = (link: TestHub, ...items: Json[]) => link.send('direct.state', { items });
/** 그 컴퓨터의 사람이 손대지 않은 초 */
const idle = (link: TestHub, seconds: number) =>
  link.send('state', { l2: { ready: true, model: 'claude-haiku' }, user_idle_s: seconds });

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const noticesOf = async (session: string): Promise<Json[]> =>
  (ok(await api.get('/api/notifications', owner)).notifications as Json[]).filter((n) =>
    String(n.link).includes(session),
  );

async function until(session: string, fits: (rows: Json[]) => boolean): Promise<Json[]> {
  let rows: Json[] = [];
  for (let i = 0; i < 100; i += 1) {
    rows = await noticesOf(session);
    if (fits(rows)) return rows;
    await pause(50);
  }
  assert.fail(`기다린 알림이 아니다: ${JSON.stringify(rows)}`);
}

before(async () => {
  pair = await sharePair();
  ({ api, owner, mine, theirs } = pair);
});
after(() => pair.close());

describe('자리를 비운 사이의 알림', () => {
  test('답을 기다리면 AI · 컴퓨터 · 폴더 이름만 적어 알리고, 터미널에서 답하면 읽음이 된다', async () => {
    const session = name('ask');
    idle(mine.link, 300);
    say(mine.link, item(session, 'wait'));
    const [notice] = await until(session, (r) => r.length === 1);
    assert.equal(notice?.kind, 'hub.direct.wait');
    assert.equal(notice?.title, 'Claude Code가 답을 기다려요');
    assert.match(String(notice?.body), /^관리자 PC .+ · shop-api 폴더$/);
    assert.equal(notice?.link, `/admin?direct=claude_code%3A${session}`);
    assert.equal(notice?.read, false);
    say(mine.link, item(session, 'work'));
    await until(session, (r) => r[0]?.read === true);
  });

  test('끝난 것 · 오류로 멈춘 것도 알리고, 일하는 중 · 멈춤은 알리지 않는다', async () => {
    const [done, fail, work, halt] = [name('done'), name('fail'), name('work'), name('halt')];
    say(
      mine.link,
      item(done, 'done', { tool: 'codex', folder: '' }),
      item(fail, 'fail'),
      item(work, 'work'),
      item(halt, 'halt'),
    );
    const [first] = await until(done, (r) => r.length === 1);
    assert.deepEqual([first?.kind, first?.title], ['hub.direct.done', 'Codex가 답을 마쳤어요']);
    assert.doesNotMatch(String(first?.body), /폴더/);
    const [second] = await until(fail, (r) => r.length === 1);
    assert.equal(second?.title, 'Claude Code가 오류로 멈췄어요');
    assert.deepEqual([await noticesOf(work), await noticesOf(halt)], [[], []]);
  });

  test('다른 내 컴퓨터를 쓰는 동안은 기다렸다가, 그 컴퓨터를 놓으면 알린다', async () => {
    const other = await computer(api, owner, `관리자 노트북 ${name('b')}`);
    try {
      const session = name('two');
      idle(other.link, 2);
      await pause(100);
      say(mine.link, item(session, 'wait'));
      await pause(400);
      assert.deepEqual(await noticesOf(session), []);
      // 끝난 것은 그사이 컴퓨터를 만졌으므로 본 것이다
      const seen = name('seen');
      say(mine.link, item(session, 'wait'), item(seen, 'done', { at: '2026-12-01T00:00:00.000Z' }));
      idle(other.link, 1);
      await pause(100);
      other.link.close();
      await other.link.closed();
      await pause(300);
      assert.deepEqual(
        [await noticesOf(session), await noticesOf(seen)],
        [[], []],
        '3분이 안 됐다',
      );
    } finally {
      other.link.close();
    }
  });

  test('팀원의 컴퓨터는 알리지 않는다', async () => {
    const session = name('member');
    idle(theirs.link, 300);
    say(theirs.link, item(session, 'wait'));
    await pause(400);
    assert.deepEqual(await noticesOf(session), []);
  });
});

describe('컴퓨터를 쓰는지 표에 적기 (5p-9)', () => {
  async function uses(): Promise<DeskUse[]> {
    const db = api.service(Database);
    const [row] = await db.sql`SELECT space_id FROM hub.hubs LIMIT 1`;
    return new DeskUses(db.sql).of(String(row?.space_id));
  }
  async function until(fits: (rows: DeskUse[]) => boolean): Promise<void> {
    let rows = await uses();
    for (let i = 0; i < 100 && !fits(rows); i += 1) {
      await pause(50);
      rows = await uses();
    }
    assert.ok(fits(rows), JSON.stringify(rows));
  }
  const using = (rows: DeskUse[]) => rows.filter((r) => r.using).length;

  test('관리자의 컴퓨터만 적고, 끊기면 놓은 것이 된다', async () => {
    const laptop = await computer(api, owner, `관리자 노트북 ${name('u')}`);
    const before = (await uses()).length;
    try {
      idle(theirs.link, 1);
      idle(laptop.link, 2);
      await until((rows) => rows.length === before + 1 && using(rows) === 1);
      idle(laptop.link, 90);
      await until((rows) => using(rows) === 0);
      idle(laptop.link, 1);
      await until((rows) => using(rows) === 1);
    } finally {
      laptop.link.close();
    }
    const now = Date.now();
    await until((rows) => using(rows) === 0 && rows.some((r) => +r.at > now - 1000));
  });
});

describe('다시 붙은 앱', () => {
  let app: ApiClient['close'] | null = null;
  after(() => app?.());

  test('놓은 지 3분이 되는 때에 스스로 알리고, 서버가 다시 떠서 같은 목록을 들어도 한 번뿐이다', async () => {
    const fresh = await sharePair();
    app = fresh.close;
    ({ api, owner } = fresh);
    const session = name('again');
    const said = item(session, 'wait');
    idle(fresh.mine.link, 178);
    say(fresh.mine.link, said);
    await pause(300);
    assert.deepEqual(await noticesOf(session), [], '아직 3분이 안 됐다');
    const [notice] = await until(session, (r) => r.length === 1);
    ok(await api.request('POST', '/api/notifications/read', owner, { ids: [notice?.id] }));

    await fresh.close();
    api = await ApiClient.start();
    app = () => api.close();
    owner = await api.signIn();
    const link = await TestHub.ready(api, fresh.mine.token, { shares: true });
    idle(link, 300);
    say(link, said);
    await pause(500);
    assert.equal((await noticesOf(session)).length, 1, '같은 물음은 한 번');
    say(link, { ...said, at: new Date().toISOString() });
    await until(session, (r) => r.length === 2);
    link.close();
  });
});
