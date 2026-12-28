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
    ];
    for (const items of bad) {
      mine.link.send('direct.state', { items });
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
