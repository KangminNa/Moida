import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { type ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { TestHub } from '../../../testing/hub-app';
import { type Computer, call, sharePair } from '../../../testing/share-pair';

// 사람이 직접 연 Claude Code · Codex 세션 (docs/허브.md 5p-4): 앱이 direct.state로 알린 것을 서버 메모리에만 두고
// 팀원 모두에게 도구 · 폴더 이름 · 상태 · 때만 보인다. 앱이 끊기면 바로 사라진다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let pair: Awaited<ReturnType<typeof sharePair>>;
let api: ApiClient;
let owner: TestUser;
let member: TestUser;
let mine: Computer;
let theirs: Computer;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}
const AT = '2026-12-28T09:00:00.000Z';
const item = (session: string, more: Json = {}): Json => ({
  tool: 'claude_code',
  session,
  folder: 'shop',
  state: 'work',
  at: AT,
  ...more,
});

const edit = (path: string, more: Json = {}): Json => ({
  ...{ repo: 'github.com/acme/shop', tree: '0a1b2c3d4e5f', path, at: AT },
  ...more,
});

/** 두 컴퓨터의 직접 연 세션이 조건에 맞을 때까지 */
async function until(who: TestUser, fits: (rows: Json[]) => boolean): Promise<Json[]> {
  let rows: Json[] = [];
  for (let i = 0; i < 100; i += 1) {
    const all = ok(await api.get('/api/direct-sessions', who)).sessions as Json[];
    rows = all.filter((s) => s.hubId === mine.id || s.hubId === theirs.id);
    if (fits(rows)) return rows;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail(`기다린 목록이 아니다: ${JSON.stringify(rows)}`);
}

before(async () => {
  pair = await sharePair();
  ({ api, owner, member, mine, theirs } = pair);
});
after(() => pair.close());

describe('직접 연 세션 (api/direct-sessions)', () => {
  test('방문자는 보지 못한다', async () => {
    assert.equal((await api.get('/api/direct-sessions', TestUser.visitor)).status, 403);
  });

  test('컴퓨터마다 따로, 관리자와 팀원에게 같은 것이 정한 칸만 보인다', async () => {
    mine.link.send('direct.state', { items: [item('m1'), item('m2', { tool: 'codex' })] });
    theirs.link.send('direct.state', { items: [item('t1', { state: 'wait', folder: '정산' })] });
    const rows = await until(owner, (r) => r.length === 3);
    assert.deepEqual(
      rows.filter((s) => s.hubId === mine.id).map((s) => [s.session, s.tool, s.ownerId]),
      [
        ['m1', 'claude_code', null],
        ['m2', 'codex', null],
      ],
    );
    const other = rows.find((s) => s.hubId === theirs.id);
    assert.deepEqual(other, {
      hubId: theirs.id,
      hub: other?.hub,
      ownerId: pair.memberId,
      tool: 'claude_code',
      session: 't1',
      folder: '정산',
      state: 'wait',
      at: AT,
      overlaps: [],
    });
    assert.match(String(other?.hub), /^민지 PC/);
    assert.deepEqual(await until(member, (r) => r.length === 3), rows);
  });

  test('경로 · 모르는 칸 · 모르는 상태 · 31개는 받지 않고 앞의 목록과 연결은 그대로', async () => {
    const bad = [
      [item('x', { folder: '/home/kim/shop' })],
      [item('x', { folder: 'C:\\work' })],
      [item('x', { cwd: '/home/kim/shop' })],
      [item('x', { state: 'thinking' })],
      [item('x', { at: '어제' })],
      Array.from({ length: 31 }, (_, n) => item(`x${n}`)),
      [item('x', { edits: [edit('/home/kim/shop/a.ts')] })],
      [item('x', { edits: [edit('C:/work/a.ts')] })],
      [item('x', { edits: [edit('../secret/a.ts')] })],
      [item('x', { edits: [edit('src\\a.ts')] })],
      [item('x', { edits: [edit('a.ts', { text: 'const a' })] })],
      [item('x', { edits: [edit('a.ts', { repo: 'https://kim:pw@github.com/a/b' })] })],
      [item('x', { edits: [edit('a.ts', { tree: '/home/kim' })] })],
    ];
    const works = [{ id: 'x', state: 'work', edits: [] }];
    for (const data of [...bad.map((items) => ({ items })), { items: [], works }]) {
      mine.link.send('direct.state', data);
      assert.equal((await mine.link.next('error')).data.code, 'invalid_request');
    }
    const rows = await until(owner, (r) => r.length === 3);
    assert.ok(!rows.some((s) => String(s.session).startsWith('x')));
    assert.equal(mine.link.closeCode, null);
  });

  test('늘 목록 전체다: 빈 목록이면 그 컴퓨터의 것만 비운다', async () => {
    mine.link.send('direct.state', { items: [] });
    const rows = await until(owner, (r) => r.length === 1);
    assert.equal(rows[0]?.hubId, theirs.id);
  });

  test('앱이 끊기면 사라지고, 다시 붙은 앱이 보낸 것이 보인다', async () => {
    theirs.link.close();
    await theirs.link.closed();
    await until(owner, (r) => r.length === 0);
    const again = await TestHub.ready(api, theirs.token, { shares: true });
    try {
      assert.deepEqual(await until(owner, (r) => r.length === 0), []);
      again.send('direct.state', { items: [item('t2')] });
      const rows = await until(member, (r) => r.length === 1);
      assert.equal(rows[0]?.session, 't2');
    } finally {
      again.close();
      await again.closed();
    }
  });
});

describe('같은 파일을 고치는 세션 (docs/허브.md 5p-6)', () => {
  let friend: TestHub;
  before(async () => {
    friend = await TestHub.ready(api, theirs.token, { shares: true });
  });
  after(async () => {
    friend.close();
    await friend.closed();
  });
  const told = async (link: TestHub) => (await link.next('direct.overlap')).data.items as Json[];
  const chatsOf = async (who: TestUser): Promise<Json[]> =>
    ok(await api.get('/api/direct-sessions', who)).chats;

  test('다른 컴퓨터의 두 사람에게 저마다 상대를 알리고, 바뀐 때만 다시 알린다', async () => {
    const own = [item('m1', { edits: [edit('src/pay/charge.ts'), edit('src/a.ts')] })];
    mine.link.send('direct.state', { items: own, works: [] });
    const [charge, readme] = [edit('src/pay/charge.ts'), edit('README.md')];
    const theirsAt = (state: string, ...edits: Json[]) =>
      friend.send('direct.state', {
        items: [item('t1', { tool: 'codex', state, edits })],
        works: [],
      });
    theirsAt('work', charge, readme);
    const [seen] = await told(mine.link);
    assert.deepEqual(seen, {
      id: seen?.id,
      kind: 'copy',
      files: ['src/pay/charge.ts'],
      at: AT,
      mine: { session: 'm1', chatId: null },
      other: {
        name: seen?.other.name,
        tool: 'codex',
        computer: seen?.other.computer,
        working: true,
      },
    });
    assert.match(String(seen?.other.name), /^민지/);
    assert.match(String(seen?.other.computer), /^민지 PC/);
    const [back] = await told(friend);
    assert.deepEqual(
      [back?.id, back?.mine.session, back?.other.tool, back?.files],
      [seen?.id, 't1', 'claude_code', ['src/pay/charge.ts']],
    );
    assert.ok(back?.other.name && !back.other.name.includes('(나)'), String(back?.other.name));

    // 웹: 겹친 파일과 상대만. 저장소의 이름 · 겹치지 않은 파일은 보이지 않는다
    const rows = await until(member, (r) => r.length === 2);
    const row = rows.find((r) => r.session === 'm1');
    assert.deepEqual(row?.overlaps, [
      {
        hub: seen?.other.computer,
        ownerId: pair.memberId,
        tool: 'codex',
        kind: 'copy',
        files: ['src/pay/charge.ts'],
        working: true,
        at: AT,
      },
    ]);
    assert.doesNotMatch(JSON.stringify(rows), /acme|README|0a1b2c3d4e5f|src\/a\.ts/);

    // 답을 마쳤어도 합칠 때 충돌할 수 있다. 상대의 모습만 바뀐다
    theirsAt('done', charge, readme);
    assert.equal((await told(mine.link))[0]?.other.working, false);
    // 겹치지 않은 파일만 바뀌면 다시 알리지 않는다: 다음에 오는 것은 때가 지나 비운 목록이다
    theirsAt('done', charge, edit('LICENSE'));
    theirsAt('done', readme);
    assert.deepEqual(await told(mine.link), []);
    assert.deepEqual(await told(friend), []);
  });

  test('Moda의 작업은 일 번호로 대화를 찾는다. 남의 컴퓨터에서 도는 일은 받지 않는다', async () => {
    const work = (id: string) => [{ id, state: 'work', edits: [edit('b.ts')] }];
    const items = [item('t1', { edits: [edit('b.ts')] })];
    friend.send('direct.state', { items, works: work(pair.taskId) });
    mine.link.send('direct.state', { items: [], works: work(pair.taskId) });
    const [seen] = await told(mine.link);
    assert.deepEqual(seen?.mine, { session: null, chatId: pair.chatId });
    assert.equal(seen?.other.tool, 'claude_code');
    const [back] = await told(friend);
    assert.deepEqual([back?.other.tool, back?.mine.session], ['moda', 't1']);
    const chat = (await chatsOf(member)).find((c) => c.chatId === pair.chatId);
    assert.deepEqual(chat?.overlaps[0]?.files, ['b.ts']);
  });

  test('한쪽 앱이 끊기면 다른 쪽에서 사라지고, 받을 줄 모르는 옛 앱에는 보내지 않는다', async () => {
    friend.close();
    await friend.closed();
    assert.deepEqual(await told(mine.link), []);
    assert.deepEqual(await chatsOf(owner), []);
    friend = await TestHub.ready(api, theirs.token, { shares: true });
    friend.send('direct.state', { items: [item('t1', { edits: [edit('b.ts')] })] });
    assert.equal((await told(mine.link))[0]?.other.tool, 'claude_code');
    await assert.rejects(friend.next('direct.overlap', 300), /받지 못했다/);
  });
});

test('도구의 세션 번호로 모인 세션을 찾는다 (api/sessions/source). 없으면 null', async () => {
  const source = randomUUID();
  const path = `/api/sessions/source?tool=claude_code&session=${source}`;
  assert.equal(ok(await api.get(path, member)).id, null);
  const line = JSON.stringify({
    sessionId: source,
    cwd: '/work/shop',
    version: '2.1.358',
    type: 'user',
    uuid: randomUUID(),
    timestamp: AT,
    message: { role: 'user', content: '장바구니 고치기' },
  });
  const pushed = await call(api, mine.token, 'session_push', {
    request_id: randomUUID(),
    tool: 'claude_code',
    file_key: `${source}.jsonl`,
    from_byte: 0,
    data: Buffer.from(`${line}\n`).toString('base64'),
  });
  assert.ok(!pushed.error, JSON.stringify(pushed));
  assert.equal(ok(await api.get(path, member)).id, pushed.sessionId);
  assert.equal(ok(await api.get(path.replace('claude_code', 'codex'), owner)).id, null);
  assert.equal((await api.get('/api/sessions/source?tool=codex', owner)).status, 400);
});
