import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, type TestUser } from '../../../testing/api-client';
import { Database } from '../../platform';

// Moda 세션 넣기 · 당겨 읽기 (S1c). 보는 사람별:
// 러너(run): 자기가 돌린 일의 task_id로만 넣는다 (origin moda, 대화 id). task_id 없이는 sessions 권한이 없어 못 넣는다
// 기기(sessions): task_id를 붙이면 못 넣는다. 작업 토큰(에이전트): session_find · outline · read · chat_read로 정리본 줄만 읽는다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let runner: string;
let otherRunner: string;
let pusher: string;
let turn: Json;
let chatId: string;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

async function tool(token: string, name: string, args: Json): Promise<{ ok: boolean; body: Json }> {
  const res = await api.mcp(token, 'tools/call', { name, arguments: args });
  const json = res.json();
  if (json.error) return { ok: false, body: { text: JSON.stringify(json.error) } };
  const result = json.result as {
    isError?: boolean;
    structuredContent?: Json;
    content: { text: string }[];
  };
  assert.ok(result, res.text);
  if (result.isError) return { ok: false, body: { text: result.content[0]?.text ?? '' } };
  return { ok: true, body: result.structuredContent ?? {} };
}

const say = (sessionId: string, uuid: string, type: 'user' | 'assistant', text: string) =>
  JSON.stringify({
    sessionId,
    cwd: '/srv/moda',
    gitBranch: 'main',
    version: '2.1.300',
    type,
    uuid,
    timestamp: '2026-12-16T00:00:01Z',
    message:
      type === 'user'
        ? { role: 'user', content: text }
        : { role: 'assistant', content: [{ type: 'text', text }] },
  });

const chunk = (fileKey: string, data: string, extra: Json = {}) => ({
  request_id: randomUUID(),
  tool: 'claude_code',
  file_key: fileKey,
  from_byte: 0,
  data: Buffer.from(data).toString('base64'),
  ...extra,
});

async function device(name: string, scopes: string[]): Promise<string> {
  const token = await api.connectDevice(owner, name);
  const devices = (await api.get('/api/devices', owner)).json().devices as Json[];
  const found = devices.find((d) => d.name === name);
  assert.ok(found);
  ok(
    await api.request('PATCH', `/api/devices/${found.id}`, owner, {
      scopes,
      version: found.version,
    }),
  );
  return token;
}

/** 이 대화의 회차를 러너가 빌린다 */
async function lease(token: string, chat: string): Promise<Json> {
  for (let round = 0; round < 20; round++) {
    const { body } = await tool(token, 'next_jobs', {
      wait_seconds: 0,
      limit: 10,
      tools: ['claude'],
    });
    const jobs = (body.jobs ?? []) as Json[];
    const mine = jobs.find((j) => j.task.payload?.chat?.chatId === chat);
    if (mine) return mine;
    if (jobs.length === 0) break;
  }
  throw new Error('빌린 일이 없다');
}

describe('Moda 세션 · 당겨 읽기', () => {
  before(async () => {
    api = await ApiClient.start();
    owner = await api.signIn();
    await api.useSiteUrl(owner);
    ok(
      await api.request('PUT', '/api/ai/claude/token', owner, {
        token: `sk-ant-oat01-${randomUUID()}`,
      }),
    );
    runner = (await api.runnerDevice(owner, 's1c-runner')).token;
    otherRunner = (await api.runnerDevice(owner, 's1c-other-runner')).token;
    pusher = await device('S1c 세션 기기', ['sessions']);
    const chat = ok(
      await api.request('POST', '/api/chats', owner, {
        requestId: randomUUID(),
        message: '배포 스크립트 고치기',
      }),
      201,
    );
    chatId = String(chat.id);
    turn = await lease(runner, chatId);
  });
  after(() => api.close());

  const moda = `${randomUUID()}`;
  const file = [
    say(moda, 'm1', 'user', '배포 스크립트의 포트를 고쳐 줘'),
    say(moda, 'm2', 'assistant', 'deploy.sh의 PORT를 8080으로 바꿨어요'),
    say(moda, 'm3', 'user', '다음은 로그 위치'),
  ]
    .map((l) => `${l}\n`)
    .join('');

  test('러너는 자기가 돌린 일의 세션만 넣는다', async () => {
    const taskId = String(turn.task.id);
    const none = await tool(runner, 'session_push', chunk(`chat-a/config/${moda}.jsonl`, file));
    assert.equal(none.ok, false, '러너는 task_id 없이 넣지 못한다');
    const stranger = await tool(
      otherRunner,
      'session_push',
      chunk(`chat-a/config/${moda}.jsonl`, file, { task_id: taskId }),
    );
    assert.equal(stranger.ok, false, '다른 러너는 못 넣는다');
    const byDevice = await tool(
      pusher,
      'session_push',
      chunk(`chat-a/config/${moda}.jsonl`, file, { task_id: taskId }),
    );
    assert.equal(byDevice.ok, false, '기기는 task_id를 붙이지 못한다');

    const pushed = await tool(
      runner,
      'session_push',
      chunk(`chat-a/config/${moda}.jsonl`, file, { task_id: taskId }),
    );
    assert.equal(pushed.ok, true, JSON.stringify(pushed.body));
    const [session] = await api.service(Database)
      .sql`SELECT origin, chat_id, task_id, line_count FROM session.sessions WHERE id = ${pushed.body.sessionId}`;
    assert.deepEqual(
      { ...session },
      { origin: 'moda', chat_id: chatId, task_id: taskId, line_count: 3 },
    );
  });

  test('기기의 세션은 origin device', async () => {
    const id = randomUUID();
    const res = await tool(
      pusher,
      'session_push',
      chunk(`${id}.jsonl`, `${say(id, 'd1', 'user', '로그 위치 찾기 · 기기')}\n`),
    );
    assert.equal(res.ok, true, JSON.stringify(res.body));
  });

  test('session_find · outline · read: 작업 토큰만, 정리본 줄만', async () => {
    const token = String(turn.run_token);
    const denied = await tool(pusher, 'session_find', { query: '포트' });
    assert.equal(denied.ok, false, '기기는 당겨 읽지 못한다');

    const found = await tool(token, 'session_find', { query: '포트', origin: 'moda' });
    assert.equal(found.ok, true, found.body.text);
    const [hit] = found.body.sessions as Json[];
    assert.ok(hit);
    assert.equal(hit.chatId, chatId);
    assert.deepEqual(hit.card, {
      firstAsk: '배포 스크립트의 포트를 고쳐 줘',
      lastAsk: '다음은 로그 위치',
      lastSummary: null,
      filesChanged: [],
      resumeSeq: 1,
    });
    assert.ok((hit.hits as Json[]).some((h) => String(h.text).includes('포트')));

    const twoOrigins = await tool(token, 'session_find', { query: '로그 위치' });
    const origins = (twoOrigins.body.sessions as Json[]).map((s) => s.origin).sort();
    assert.deepEqual(origins, ['device', 'moda']);
    const byChat = await tool(token, 'session_find', { chat_id: chatId });
    assert.deepEqual(
      (byChat.body.sessions as Json[]).map((s) => s.id),
      [hit.id],
    );
    const bad = await tool(token, 'session_find', { origin: 'web' });
    assert.equal(bad.ok, false);

    const outline = await tool(token, 'session_outline', { session_id: hit.id });
    assert.equal(outline.ok, true, outline.body.text);
    assert.deepEqual(
      (outline.body.marks as Json[]).map((m) => m.seq),
      [1, 3],
    );
    assert.equal(outline.body.more, false);

    const first = await tool(token, 'session_read', { session_id: hit.id, from_seq: 1, to_seq: 2 });
    assert.deepEqual(
      (first.body.lines as Json[]).map((l) => l.seq),
      [1, 2],
    );
    assert.equal(first.body.nextSeq, 3);
    const users = await tool(token, 'session_read', {
      session_id: hit.id,
      from_seq: 1,
      roles: ['user'],
    });
    assert.deepEqual(
      (users.body.lines as Json[]).map((l) => l.seq),
      [1, 3],
    );
    assert.equal(users.body.nextSeq, null);

    const resume = await tool(token, 'session_read', { session_id: hit.id, from: 'resume' });
    assert.deepEqual(
      (resume.body.lines as Json[]).map((l) => l.seq),
      [1, 2, 3],
      'compact가 없으면 처음부터',
    );
    const both = await tool(token, 'session_read', {
      session_id: hit.id,
      from: 'resume',
      from_seq: 1,
    });
    assert.equal(both.ok, false, 'from_seq와 from은 하나만');
    const neither = await tool(token, 'session_read', { session_id: hit.id });
    assert.equal(neither.ok, false);

    const missing = await tool(token, 'session_read', { session_id: randomUUID(), from_seq: 1 });
    assert.equal(missing.ok, false);
    assert.match(missing.body.text, /세션/);
  });

  test('지난 세션 읽기(memory) 기기: 세 도구를 읽는다, 없으면 못 읽는다 (B1)', async () => {
    const reader = await device('B1 지난 세션 읽기', ['memory']);
    const found = await tool(reader, 'session_find', { query: '포트' });
    assert.equal(found.ok, true, found.body.text);
    const [hit] = found.body.sessions as Json[];
    assert.ok(hit);
    const outline = await tool(reader, 'session_outline', { session_id: hit.id });
    assert.equal(outline.ok, true, outline.body.text);
    const read = await tool(reader, 'session_read', { session_id: hit.id, from: 'resume' });
    assert.equal(read.ok, true, read.body.text);
    assert.ok((read.body.lines as Json[]).length > 0);
    const push = await tool(reader, 'session_push', chunk(`${randomUUID()}.jsonl`, ''));
    assert.equal(push.ok, false, 'memory는 넣지 못한다');
    const chat = await tool(reader, 'chat_read', { from_turn: 1 });
    assert.equal(chat.ok, false, 'memory는 대화를 읽지 못한다');
  });

  test('회차 · 대상: outline의 turns, find target, session_trail (C1)', async () => {
    const sid = randomUUID();
    const rec = (uuid: string, type: 'user' | 'assistant', content: unknown) =>
      JSON.stringify({
        sessionId: sid,
        cwd: '/srv/moda',
        type,
        uuid,
        timestamp: '2026-12-17T00:00:01Z',
        message: { role: type, content },
      });
    const data = [
      rec('t1', 'user', 'judge.ts의 판정을 고쳐 줘'),
      rec('t2', 'assistant', [
        {
          type: 'tool_use',
          id: 'w1',
          name: 'Edit',
          input: { file_path: '/srv/moda/src/judge.ts' },
        },
      ]),
      rec('t3', 'user', [{ type: 'tool_result', tool_use_id: 'w1', content: '고쳤어요' }]),
      rec('t4', 'assistant', [{ type: 'text', text: '판정을 고쳤어요' }]),
      rec('t5', 'user', '진행'),
    ]
      .map((l) => `${l}\n`)
      .join('');
    const pushed = await tool(pusher, 'session_push', chunk(`${randomUUID()}.jsonl`, data));
    assert.equal(pushed.ok, true, pushed.body.text);
    const id = String(pushed.body.sessionId);
    const reader = await device('C1 지난 세션 읽기', ['memory']);

    const outline = await tool(reader, 'session_outline', { session_id: id });
    assert.equal(outline.ok, true, outline.body.text);
    const turns = outline.body.turns as Json[];
    assert.deepEqual(
      turns.map((t) => [t.n, t.ask, t.state, t.why]),
      [
        [1, 'judge.ts의 판정을 고쳐 줘', 'resolved', '다음 말이 승인'],
        [2, '진행', 'open', '마지막 회차'],
      ],
    );
    assert.deepEqual(turns[0]?.targets, [
      { kind: 'file', key: 'src/judge.ts', verbs: ['write'], failed: 0 },
    ]);
    assert.deepEqual([turns[0]?.from, turns[0]?.to, turns[0]?.decision], [1, 3, '판정을 고쳤어요']);

    const found = await tool(reader, 'session_find', { target: 'file:judge.ts' });
    assert.equal(found.ok, true, found.body.text);
    const hit = (found.body.sessions as Json[]).find((x) => x.id === id);
    assert.deepEqual(
      hit?.turns.map((t: Json) => [t.n, t.ask]),
      [[1, 'judge.ts의 판정을 고쳐 줘']],
    );
    const none = await tool(reader, 'session_find', { target: 'file:없는파일.ts' });
    assert.equal((none.body.sessions as Json[]).length, 0);
    const bad = await tool(reader, 'session_find', { target: 'judge.ts' });
    assert.equal(bad.ok, false);

    const trail = await tool(reader, 'session_trail', { target: 'file:src/judge.ts' });
    assert.equal(trail.ok, true, trail.body.text);
    assert.equal(trail.body.target, 'file:src/judge.ts');
    const [event] = trail.body.events as Json[];
    assert.deepEqual(
      [event?.sessionId, event?.n, event?.verbs, event?.failed, event?.state],
      [id, 1, ['write'], false, 'resolved'],
    );
    const reads = await tool(reader, 'session_trail', { target: 'file:judge.ts', verb: 'read' });
    assert.equal((reads.body.events as Json[]).length, 0);

    const web = ok(await api.get('/api/sessions/trail?target=file%3Ajudge.ts', owner));
    assert.equal((web.events as Json[])[0]?.sessionId, id);
    assert.equal((await api.get('/api/sessions/trail?target=judge.ts', owner)).status, 400);
    const list = ok(await api.get('/api/sessions?target=file%3Ajudge.ts', owner));
    assert.deepEqual(
      (list.sessions as Json[]).map((x) => x.id),
      [id],
    );
  });

  test('규칙 카드 · 이어 읽기: 마지막 compact 요약과 그 뒤 (S1d)', async () => {
    const id = randomUUID();
    const compact = JSON.stringify({
      sessionId: id,
      type: 'user',
      uuid: 'c3',
      isCompactSummary: true,
      timestamp: '2026-12-16T00:00:03Z',
      message: {
        role: 'user',
        content:
          'This session is being continued from a previous conversation.\n\nSummary:\n캐시 키를 사용자별로 나눴다. 남은 일: 만료 시험',
      },
    });
    const lines = [
      say(id, 'c1', 'user', '캐시 키 나누기'),
      say(id, 'c2', 'assistant', '나눴어요'),
      compact,
      say(id, 'c4', 'user', '만료 시험도 써 줘'),
    ];
    const pushed = await tool(
      pusher,
      'session_push',
      chunk(`${id}.jsonl`, lines.map((l) => `${l}\n`).join('')),
    );
    assert.equal(pushed.ok, true, JSON.stringify(pushed.body));

    const token = String(turn.run_token);
    const found = await tool(token, 'session_find', { query: '캐시 키' });
    const hit = (found.body.sessions as Json[]).find((s) => s.id === pushed.body.sessionId);
    assert.ok(hit, JSON.stringify(found.body));
    assert.equal(hit.card.firstAsk, '캐시 키 나누기');
    assert.equal(hit.card.lastAsk, '만료 시험도 써 줘');
    assert.equal(hit.card.lastSummary, '캐시 키를 사용자별로 나눴다. 남은 일: 만료 시험');
    assert.equal(hit.card.resumeSeq, 3);

    const outline = await tool(token, 'session_outline', { session_id: hit.id });
    assert.equal(outline.body.session.card.resumeSeq, 3);

    const resume = await tool(token, 'session_read', { session_id: hit.id, from: 'resume' });
    assert.equal(resume.ok, true, resume.body.text);
    assert.deepEqual(
      (resume.body.lines as Json[]).map((l) => [l.seq, l.role]),
      [
        [3, 'summary'],
        [4, 'user'],
      ],
    );
    assert.equal(resume.body.nextSeq, null);
  });

  test('chat_read: 기본은 이 일의 대화, 회차 범위', async () => {
    const token = String(turn.run_token);
    const read = await tool(token, 'chat_read', { from_turn: 1 });
    assert.equal(read.ok, true, read.body.text);
    assert.equal(read.body.chatId, chatId);
    assert.equal(read.body.lastTurn, 1);
    assert.deepEqual(
      (read.body.turns as Json[]).map((t) => [t.turn, t.instruction]),
      [[1, '배포 스크립트 고치기']],
    );
    assert.equal(read.body.nextTurn, null);
    const other = await tool(token, 'chat_read', { chat_id: randomUUID(), from_turn: 1 });
    assert.equal(other.ok, false);
    const denied = await tool(pusher, 'chat_read', { from_turn: 1 });
    assert.equal(denied.ok, false);
  });
});
