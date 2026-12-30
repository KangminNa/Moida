import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, type TestUser } from '../../../testing/api-client';
import { type Computer, call as callTool, computer } from '../../../testing/share-pair';
import { OutboxWorker } from '../../platform';

// 터미널의 세션을 그대로 이어서 하기 (docs/허브.md 5p-7): 내 컴퓨터에서 내가 연 Claude Code · Codex 세션을 이어받은 대화의
// 첫 실행에는 갈라 열 세션의 번호가 오고, 그 대화는 그 도구의 AI가 한다. 터미널이 답하는 중이면 그 답이 끝난 뒤에 빌려준다. 나머지는 예전처럼 글로 옮긴 이야기로 시작한다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;
type Who = { user: TestUser; pc: Computer };

const DIR = '/work/shop';
const mark = randomUUID().slice(0, 6);

let api: ApiClient;
let admin: Who;
let minsu: Who;
let ticking: NodeJS.Timeout;
const ticks = new Set<Promise<unknown>>();

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}
const call = (token: string, name: string, args: Json) => callTool(api, token, name, args);
const post = (path: string, who: Who, body: Json = {}) => api.request('POST', path, who.user, body);
const open = (who: Who, body: Json = {}) =>
  post('/api/chats', who, {
    requestId: randomUUID(),
    message: `이어서 해 줘 ${mark}`,
    target: who.pc.id,
    workDir: DIR,
    ...body,
  });
const BOTH = ['claude', 'codex'];
/** 그 대화의 회차를 빌린다. forks가 비면 갈라 열지 못하는 옛 앱. logins: 그 컴퓨터에 로그인된 AI */
async function lease(
  who: Who,
  chatId: string,
  forks = BOTH,
  tries = 60,
  logins = BOTH,
): Promise<Json> {
  const args = { tools: BOTH, own_logins: logins, wait_seconds: 0, limit: 10, forks };
  for (let i = 0; i < tries; i += 1) {
    const { jobs } = await call(who.pc.token, 'next_jobs', args);
    const job = (jobs as Json[]).find((j) => j.task.payload?.chat?.chatId === chatId);
    if (job) return job;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('회차를 빌리지 못했다');
}
async function finish(who: Who, job: Json, more: Json = {}): Promise<void> {
  if (more.cli_session) {
    const run = { task_id: job.task.id, run_id: job.run_id, events: [], ...more };
    const told = await call(who.pc.token, 'report_progress', run);
    assert.ok(!told.error, JSON.stringify(told));
  }
  const got = await call(who.pc.token, 'submit_result', {
    task_id: job.task.id,
    request_id: randomUUID(),
    status: 'done',
    result: { text: '했어요' },
  });
  assert.ok(!got.error, JSON.stringify(got));
}
const say = async (who: Who, chatId: string, message: string) => {
  const { chat } = ok(await api.get(`/api/chats/${chatId}`, who.user));
  const body = { requestId: randomUUID(), version: chat.version, message };
  ok(await post(`/api/chats/${chatId}/messages`, who, body), 201);
};

type Line = readonly ['user' | 'assistant', string];
const TALK: readonly Line[] = [
  ['user', '장바구니 고쳐 줘'],
  ['assistant', '원인은 캐시예요'],
  ['user', '그럼 고쳐'],
  ['assistant', '고쳤어요'],
];
/** 그 사람의 컴퓨터가 터미널의 세션 하나를 올린다 */
async function terminal(who: Who, tool = 'claude_code', talk = TALK, later: readonly Line[] = []) {
  const source = randomUUID();
  const lines =
    tool === 'codex'
      ? [
          { type: 'session_meta', payload: { id: source, cwd: DIR, cli_version: '0.164.0' } },
          ...[...talk, ...later]
            .flatMap(([role, message]) =>
              role === 'user'
                ? [{ type: 'task_started' }, { type: 'user_message', message }]
                : [{ type: 'agent_message', message }, { type: 'task_complete' }],
            )
            .map((payload) => ({ type: 'event_msg', payload })),
        ].map((l, i) => ({ timestamp: `2026-12-20T00:0${i}:00Z`, ...l }))
      : [...talk, ...later].map(([role, text], i) => ({
          type: role,
          uuid: randomUUID(),
          sessionId: source,
          cwd: DIR,
          version: '2.1.302',
          timestamp: `2026-12-20T00:0${i}:00Z`,
          message: { role, content: role === 'user' ? text : [{ type: 'text', text }] },
        }));
  const textOf = (part: readonly object[]) => part.map((l) => `${JSON.stringify(l)}\n`).join('');
  const push = async (text: string, from_byte: number) => {
    const pushed = await call(who.pc.token, 'session_push', {
      ...{ request_id: randomUUID(), tool, file_key: `projects/-w/${source}.jsonl`, from_byte },
      data: Buffer.from(text).toString('base64'),
    });
    assert.ok(pushed.sessionId, JSON.stringify(pushed));
    return String(pushed.sessionId);
  };
  const cut = lines.length - later.length * (tool === 'codex' ? 2 : 1);
  const first = textOf(lines.slice(0, cut));
  const id = await push(first, 0);
  /** 터미널에서 이어진 말(later)을 올린다 */
  const more = () => push(textOf(lines.slice(cut)), Buffer.byteLength(first));
  return { id, source, more };
}
const states = (who: Who, session: string, state: string, tool = 'claude_code') =>
  who.pc.link.send('direct.state', {
    items: [{ tool, session, folder: 'shop', state, at: '2026-12-30T00:00:00.000Z' }],
  });
const said = (job: Json) => JSON.stringify(job.task.payload.chat.history);

before(async () => {
  api = await ApiClient.start();
  const owner = await api.signIn();
  await api.useSiteUrl(owner);
  const joined = await api.joinMember(owner, `이음${mark}`);
  admin = { user: owner, pc: await computer(api, owner, `이어서 관리자 ${mark}`) };
  minsu = { user: joined.user, pc: await computer(api, joined.user, `이어서 민수 ${mark}`) };
  const worker = api.service(OutboxWorker);
  ticking = setInterval(() => {
    const tick = worker.tick().finally(() => ticks.delete(tick));
    ticks.add(tick);
  }, 50);
  const grant = { hand: 'files', target: '/work', mode: 'write' };
  for (const who of [admin, minsu])
    ok(await post(`/api/hubs/${who.pc.id}/grants`, who, grant), 201);
});
after(async () => {
  clearInterval(ticking);
  admin.pc.link.close();
  minsu.pc.link.close();
  await Promise.all(ticks);
  return api.close();
});

describe('터미널의 세션을 그대로 이어서 하기 (next_jobs run.fork)', () => {
  test('내 컴퓨터의 내 세션: 카드에 자리가 있고, 첫 실행에만 그 세션의 번호가 온다', async () => {
    for (const who of [admin, minsu]) {
      const { id, source } = await terminal(who);
      const seen = ok(await api.get(`/api/takeover?sessionId=${id}`, who.user));
      assert.deepEqual(
        [seen.go, seen.code],
        [{ hubId: who.pc.id, path: DIR, session: source }, null],
      );
      const chat = ok(await open(who, { takeover: { sessionId: id, turn: 2 } }), 201);
      const job = await lease(who, chat.id);
      assert.deepEqual(job.run.fork, { cli_session: source });
      assert.equal(job.run.resume, null);
      // 못 열 때 쓸 이야기도 함께 온다
      assert.match(said(job), /원인은 캐시예요/);
      await finish(who, job, { cli_session: randomUUID() });

      await say(who, chat.id, '하나 더');
      const next = await lease(who, chat.id);
      assert.equal(next.run.fork, undefined, '이미 이어서 한 세션이 있다');
      await finish(who, next);
    }
  });

  test('처음 실행이 세션을 열기 전에 끝났으면 다음에 다시 연다', async () => {
    const { id, source } = await terminal(admin);
    const chat = ok(await open(admin, { takeover: { sessionId: id, turn: 2 } }), 201);
    await finish(admin, await lease(admin, chat.id));
    await say(admin, chat.id, '다시');
    const next = await lease(admin, chat.id);
    assert.deepEqual(next.run.fork, { cli_session: source });
    await finish(admin, next);
  });

  test('Codex 세션이면 Codex가 갈라 열고, 다음 회차도 Codex가 한다', async () => {
    const { id, source } = await terminal(minsu, 'codex');
    const seen = ok(await api.get(`/api/takeover?sessionId=${id}`, minsu.user));
    assert.deepEqual(seen.go, { hubId: minsu.pc.id, path: DIR, session: source });
    const chat = ok(await open(minsu, { takeover: { sessionId: id, turn: 2 } }), 201);
    const job = await lease(minsu, chat.id);
    assert.deepEqual([job.agent.tool, job.run.fork], ['codex', { cli_session: source }]);
    assert.match(said(job), /원인은 캐시예요/);
    await finish(minsu, job, { cli_session: randomUUID() });
    await say(minsu, chat.id, '하나 더');
    const next = await lease(minsu, chat.id);
    assert.deepEqual([next.agent.tool, next.run.fork], ['codex', undefined]);
    await finish(minsu, next);
  });

  test('글로만 이어받는 것: 옛 앱 · 남의 세션 · 앞 회차 · Codex 로그인이 없는 컴퓨터', async () => {
    const mine = await terminal(admin);
    const theirs = await terminal(minsu);
    const codex = await terminal(admin, 'codex');
    const tries = [
      ['옛 앱', mine.id, 2, [], BOTH],
      ['앞 회차', mine.id, 1, BOTH, BOTH],
      ['남의 세션', theirs.id, 2, BOTH, BOTH],
      ['Codex를 열지 못하는 앱', codex.id, 2, ['claude'], BOTH],
      ['Codex 로그인 없음', codex.id, 2, BOTH, ['claude']],
      ['Codex의 앞 회차', codex.id, 1, BOTH, BOTH],
    ] as const;
    for (const [name, sessionId, turn, forks, logins] of tries) {
      const chat = ok(await open(admin, { takeover: { sessionId, turn } }), 201);
      const job = await lease(admin, chat.id, [...forks], 60, [...logins]);
      assert.deepEqual([job.agent.tool, job.run.fork], ['claude', undefined], name);
      assert.match(said(job), /원인은 캐시예요/, name);
      await finish(admin, job);
    }
    assert.equal(ok(await api.get(`/api/takeover?sessionId=${theirs.id}`, admin.user)).go, null);
  });

  test('터미널이 답하는 중이면 그 답이 끝난 뒤에 빌려준다. 묻고 기다리는 중이면 바로', async () => {
    // Codex의 회차는 답이 끝나야 서버에 들어온다: 사람은 앞 회차까지만 보고 이어받는다
    for (const [tool, seen, turn] of [
      ['claude_code', 3, 2],
      ['codex', 2, 1],
    ] as const) {
      const talk = [TALK.slice(0, seen), TALK.slice(seen)] as const;
      const { id, source, more } = await terminal(admin, tool, ...talk);
      states(admin, source, 'work', tool);
      await new Promise((r) => setTimeout(r, 200));
      // 아직 끝나지 않은 회차도 이어받는다 (남의 세션이면 422)
      const chat = ok(await open(admin, { takeover: { sessionId: id, turn } }), 201);
      await assert.rejects(lease(admin, chat.id, BOTH, 8), /빌리지 못했다/, tool);
      await more();
      states(admin, source, 'wait', tool);
      const job = await lease(admin, chat.id);
      assert.deepEqual(job.run.fork, { cli_session: source });
      await finish(admin, job);
    }

    const theirs = await terminal(minsu, 'claude_code', TALK.slice(0, 3));
    const no = await open(admin, { takeover: { sessionId: theirs.id, turn: 2 } });
    assert.deepEqual([no.status, no.json().reason], [422, 'turn_open'], no.text);
  });

  test('이어서 한 세션이 모이면 터미널로 다시 가져갈 자리를 준다', async () => {
    const { id } = await terminal(admin);
    const chat = ok(await open(admin, { takeover: { sessionId: id, turn: 2 } }), 201);
    const links = `/api/takeover/links?chatId=${chat.id}`;
    assert.equal(ok(await api.get(links, admin.user)).back, null);
    const job = await lease(admin, chat.id);
    const cli = randomUUID();
    const file = `0a1b/config/projects/-w/${cli}.jsonl`;
    const line = {
      ...{ type: 'user', uuid: randomUUID(), sessionId: cli, cwd: DIR, version: '2.1.302' },
      timestamp: new Date().toISOString(),
      message: { role: 'user', content: '이어서' },
    };
    const pushed = await call(admin.pc.token, 'session_push', {
      ...{ request_id: randomUUID(), tool: 'claude_code', file_key: file, from_byte: 0 },
      task_id: job.task.id,
      data: Buffer.from(`${JSON.stringify(line)}\n`).toString('base64'),
    });
    assert.ok(pushed.sessionId, JSON.stringify(pushed));
    assert.equal(ok(await api.get(`/api/chats/${chat.id}`, admin.user)).chat.fromSession, true);
    const { back } = ok(await api.get(links, admin.user));
    assert.deepEqual(back, { hubId: admin.pc.id, path: DIR, tool: 'claude_code', file });
    assert.equal(
      ok(await api.get(links, minsu.user)).back,
      null,
      '남의 컴퓨터의 경로는 보이지 않는다',
    );
    await finish(admin, job);
  });
});
