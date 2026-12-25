import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type TestUser } from '../../../testing/api-client';
import { TestHub } from '../../../testing/hub-app';
import { Database, SystemActor } from '../../platform';
import { SessionReparseService } from './session-reparse.service';

// 세션 받기 (S1b): MCP session_push. 보는 사람별: sessions 권한의 기기 · 권한 없는 기기.
// 자리로 이어 붙이고(겹침 · 409 session_gap), 같은 request_id는 처음 답, 줄 중간에서 끊겨도 정리본은 같다, 비밀값은 지운다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let pusher: string;
let other: string;

const base = { sessionId: 'src-1', cwd: '/w/app', gitBranch: 'main', version: '2.1.300' };
const say = (uuid: string, text: string, sessionId = base.sessionId) =>
  JSON.stringify({
    ...base,
    sessionId,
    type: 'user',
    uuid,
    timestamp: '2026-12-16T00:00:01Z',
    message: { role: 'user', content: text },
  });

async function device(name: string, scopes: string[]): Promise<string> {
  const token = await api.connectDevice(owner, name);
  const devices = (await api.get('/api/devices', owner)).json().devices as Json[];
  const found = devices.find((d) => d.name === name);
  assert.ok(found);
  const res = await api.request('PATCH', `/api/devices/${found.id}`, owner, {
    scopes,
    version: found.version,
  });
  assert.equal(res.status, 200, res.text);
  return token;
}

async function push(token: string, args: Json): Promise<{ ok: boolean; body: Json }> {
  const res = await api.mcp(token, 'tools/call', { name: 'session_push', arguments: args });
  const result = res.json().result as {
    isError?: boolean;
    structuredContent?: Json;
    content: { text: string }[];
  };
  assert.ok(result, res.text);
  if (result.isError) return { ok: false, body: JSON.parse(result.content[0]?.text ?? '{}') };
  return { ok: true, body: result.structuredContent ?? {} };
}

const rec = (uuid: string, type: 'user' | 'assistant', content: unknown, sessionId: string) =>
  JSON.stringify({
    ...base,
    sessionId,
    type,
    uuid,
    timestamp: '2026-12-16T00:00:02Z',
    message: { role: type, content },
  });

async function turns(sessionId: string): Promise<Json[]> {
  return api.service(Database).sql`
    SELECT t.n, t.seq_from, t.seq_to, t.ask, t.decision, t.errors, t.ended_failed,
           coalesce((SELECT array_agg(kind || ':' || key || ':' || verb || ':' || hits || ':' || failed
                      ORDER BY kind, key, verb) FROM session.turn_targets WHERE turn_id = t.id), '{}') AS targets
      FROM session.turns t WHERE t.session_id = ${sessionId} ORDER BY t.n`;
}

const chunk = (fileKey: string, from: number, data: Buffer | string, requestId = randomUUID()) => ({
  request_id: requestId,
  tool: 'claude_code',
  file_key: fileKey,
  from_byte: from,
  data: Buffer.from(data).toString('base64'),
});

async function lines(sessionId: string): Promise<Json[]> {
  return api.service(Database)
    .sql`SELECT seq, role, kind, text FROM session.lines WHERE session_id = ${sessionId} ORDER BY seq`;
}

describe('session_push', () => {
  before(async () => {
    api = await ApiClient.start();
    owner = await api.signIn();
    await api.useSiteUrl(owner);
    pusher = await device('세션 기기', ['sessions']);
    other = await device('읽기 기기', ['read_public']);
  });
  after(() => api.close());

  test('권한 없는 기기는 못 올린다', async () => {
    const res = await api.mcp(other, 'tools/call', {
      name: 'session_push',
      arguments: chunk('a.jsonl', 0, `${say('u1', 'hi')}\n`),
    });
    assert.ok(res.text.includes('sessions') || res.json().error, res.text);
  });

  test('허브 기기도 올린다 (T6: 허브 앱의 세션 가져오기, 따로 세션 기기 없이)', async () => {
    const hub = await TestHub.device(api, owner, '세션 허브');
    const got = await push(hub, chunk('hub/a.jsonl', 0, `${say('h1', '허브에서')}\n`));
    assert.equal(got.ok, true, JSON.stringify(got.body));
    assert.equal(got.body.added, 1);
  });

  test('이어 올리기 · 같은 요청 · 겹친 조각 · 틈', async () => {
    const file = Buffer.from(`${say('u1', '첫 말')}\n${say('u2', '둘째 말')}\n`);
    const cut = 30;
    const first = chunk('b.jsonl', 0, file.subarray(0, cut));
    const one = await push(pusher, first);
    assert.equal(one.ok, true, JSON.stringify(one.body));
    assert.deepEqual([one.body.toByte, one.body.added, one.body.duplicate], [cut, 0, false]);
    const again = await push(pusher, first);
    assert.deepEqual(again.body, one.body);
    const dup = await push(pusher, chunk('b.jsonl', 0, file.subarray(0, cut)));
    assert.deepEqual([dup.body.toByte, dup.body.duplicate], [cut, true]);
    const gap = await push(pusher, chunk('b.jsonl', cut + 5, file.subarray(cut + 5)));
    assert.equal(gap.ok, false);
    assert.equal(gap.body.reason, 'session_gap');
    assert.equal(gap.body.expected, cut);
    const two = await push(pusher, chunk('b.jsonl', cut, file.subarray(cut)));
    assert.deepEqual([two.body.toByte, two.body.added], [file.length, 2]);
    const rows = await lines(String(one.body.sessionId));
    assert.deepEqual(
      rows.map((r) => [r.seq, r.role, r.kind, r.text]),
      [
        [1, 'user', 'say', '첫 말'],
        [2, 'user', 'say', '둘째 말'],
      ],
    );
    const [session] = await api.service(Database)
      .sql`SELECT source_id, cwd, branch, raw_bytes, line_count FROM session.sessions WHERE id = ${one.body.sessionId}`;
    assert.deepEqual(
      { ...session },
      { source_id: 'src-1', cwd: '/w/app', branch: 'main', raw_bytes: file.length, line_count: 2 },
    );
    const chunks = await api.service(Database)
      .sql`SELECT count(*)::int AS n FROM session.raw_chunks WHERE session_id = ${one.body.sessionId}`;
    assert.equal(chunks[0]?.n, 2);
  });

  test('비밀값은 정리본에서 지운다 (원본은 그대로 보관)', async () => {
    const secret = 'ghp_abcdefghijklmnopqrstuvwxyz0123456789';
    const res = await push(pusher, {
      ...chunk('c.jsonl', 0, `${say('u1', `토큰은 ${secret}`, 'src-2')}\n`),
      title: secret,
    });
    const rows = await lines(String(res.body.sessionId));
    assert.equal(rows.length, 1);
    assert.match(String(rows[0]?.text), /^토큰은 \[비밀 \w{4}\]$/);
    // 제목에서도. 옛 세션을 다시 만들 때 앞서 받은 제목도 가린다
    const id = String(res.body.sessionId);
    const db = api.service(Database);
    const title = async () =>
      (await db.sql`SELECT given_title FROM session.sessions WHERE id = ${id}`)[0]?.given_title;
    const hidden = await title();
    assert.match(hidden, /^\[비밀 \w{4}\]$/);
    await db.sql`UPDATE session.sessions SET parse_rev = 0, given_title = ${secret} WHERE id = ${id}`;
    await api.service(SessionReparseService).reparseStale(new SystemActor());
    assert.equal(await title(), hidden);
  });

  test('옛 판의 세션은 원본에서 정리본을 다시 만든다', async () => {
    const file = Buffer.from(`${say('u1', '하나', 'src-3')}\n${say('u2', '둘', 'src-3')}\n`);
    const first = await push(pusher, chunk('e.jsonl', 0, file.subarray(0, 20)));
    await push(pusher, chunk('e.jsonl', 20, file.subarray(20)));
    const id = String(first.body.sessionId);
    const db = api.service(Database);
    const before = await lines(id);
    await db.sql`UPDATE session.sessions SET parse_rev = 0, line_count = 0 WHERE id = ${id}`;
    await db.sql`DELETE FROM session.lines WHERE session_id = ${id}`;
    const n = await api.service(SessionReparseService).reparseStale(new SystemActor());
    assert.ok(n >= 1);
    assert.deepEqual(await lines(id), before);
    const [row] = await db.sql`SELECT parse_rev, line_count FROM session.sessions WHERE id = ${id}`;
    assert.deepEqual([row?.parse_rev > 0, row?.line_count], [true, 2]);
  });

  test('옛 판의 세션에 조각이 더 와도 다시 만들 차례로 남는다', async () => {
    const file = Buffer.from(`${say('u1', '하나', 'src-4')}\n${say('u2', '둘', 'src-4')}\n`);
    const first = await push(pusher, chunk('f.jsonl', 0, file.subarray(0, file.indexOf(10) + 1)));
    const id = String(first.body.sessionId);
    const db = api.service(Database);
    await db.sql`UPDATE session.sessions SET parse_rev = 0 WHERE id = ${id}`;
    await db.sql`UPDATE session.lines SET text = '옛 판의 글' WHERE session_id = ${id}`;
    await push(pusher, chunk('f.jsonl', file.indexOf(10) + 1, file.subarray(file.indexOf(10) + 1)));
    const rev = async () =>
      (await db.sql`SELECT parse_rev FROM session.sessions WHERE id = ${id}`)[0]?.parse_rev;
    assert.equal(await rev(), 0);
    await api.service(SessionReparseService).reparseStale(new SystemActor());
    assert.deepEqual(
      [(await rev()) > 0, (await lines(id)).map((l) => l.text)],
      [true, ['하나', '둘']],
    );
  });

  test('회차: 사람 말마다 하나, 조각을 넘어 이어지고 다시 파싱해도 같다 (C1)', async () => {
    const sid = 'src-turn';
    const file = Buffer.from(
      [
        rec('a1', 'user', 'turns.ts 고쳐 줘', sid),
        rec(
          'a2',
          'assistant',
          [
            {
              type: 'tool_use',
              id: 'e1',
              name: 'Edit',
              input: { file_path: '/w/app/src/turns.ts' },
            },
          ],
          sid,
        ),
        rec(
          'a3',
          'user',
          [{ type: 'tool_result', tool_use_id: 'e1', is_error: true, content: '실패' }],
          sid,
        ),
        rec(
          'a4',
          'assistant',
          [
            {
              type: 'tool_use',
              id: 'e2',
              name: 'Edit',
              input: { file_path: '/w/app/src/turns.ts' },
            },
          ],
          sid,
        ),
        rec('a5', 'user', [{ type: 'tool_result', tool_use_id: 'e2', content: '고쳤어요' }], sid),
        rec('a6', 'assistant', [{ type: 'text', text: '고쳤어요' }], sid),
        rec('a7', 'user', '진행', sid),
        rec(
          'a8',
          'assistant',
          [
            {
              type: 'tool_use',
              id: 'b1',
              name: 'Bash',
              input: { command: 'git push origin main' },
            },
          ],
          sid,
        ),
        rec('a9', 'user', [{ type: 'tool_result', tool_use_id: 'b1', content: 'ok' }], sid),
      ].join('\n') + '\n',
    );
    const cut = file.indexOf('"a5"') - 20;
    const first = await push(pusher, chunk('turn.jsonl', 0, file.subarray(0, cut)));
    await push(pusher, chunk('turn.jsonl', cut, file.subarray(cut)));
    const id = String(first.body.sessionId);
    const got = await turns(id);
    assert.deepEqual(
      got.map((t) => [t.n, t.ask, t.decision, t.errors, t.ended_failed]),
      [
        [1, 'turns.ts 고쳐 줘', '고쳤어요', 1, false],
        [2, '진행', null, 0, false],
      ],
    );
    assert.deepEqual(got[0]?.targets, ['file:src/turns.ts:write:2:1']);
    assert.ok(
      ((got[1]?.targets ?? []) as string[]).some((t) => t.startsWith('command:git push:run:1')),
      String(got[1]?.targets),
    );
    const db = api.service(Database);
    await db.sql`UPDATE session.sessions SET parse_rev = 0 WHERE id = ${id}`;
    await api.service(SessionReparseService).reparseStale(new SystemActor());
    assert.deepEqual(await turns(id), got);
  });

  test('바깥 제목: 조각과 함께 · 제목만 · 다시 파싱해도 남는다 (S1e)', async () => {
    const db = api.service(Database);
    const file = Buffer.from(`${say('u1', '첫 말', 'src-4')}\n`);
    const first = await push(pusher, { ...chunk('t.jsonl', 0, file), title: '배포 정리' });
    assert.equal(first.ok, true, JSON.stringify(first.body));
    const id = String(first.body.sessionId);
    const titleOf = async () =>
      (await db.sql`SELECT given_title FROM session.sessions WHERE id = ${id}`)[0]?.given_title;
    assert.equal(await titleOf(), '배포 정리');

    const renamed = await push(pusher, {
      request_id: randomUUID(),
      tool: 'claude_code',
      file_key: 't.jsonl',
      from_byte: file.length,
      title: '배포 스크립트 정리',
    });
    assert.equal(renamed.ok, true, JSON.stringify(renamed.body));
    assert.deepEqual(
      [renamed.body.sessionId, renamed.body.toByte, renamed.body.added, renamed.body.duplicate],
      [id, file.length, 0, true],
    );
    assert.equal(await titleOf(), '배포 스크립트 정리');

    const empty = await push(pusher, { ...chunk('t.jsonl', file.length, ''), data: '' });
    assert.equal(empty.ok, false, '제목 없이 빈 조각은 400');

    await db.sql`UPDATE session.sessions SET parse_rev = 0 WHERE id = ${id}`;
    await api.service(SessionReparseService).reparseStale(new SystemActor());
    assert.equal(await titleOf(), '배포 스크립트 정리');
  });

  test('모르는 도구는 422', async () => {
    const res = await push(pusher, { ...chunk('d.jsonl', 0, 'x\n'), tool: 'cursor' });
    assert.equal(res.ok, false);
  });
});
