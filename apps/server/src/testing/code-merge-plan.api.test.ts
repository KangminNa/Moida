import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { after, before, describe, mock, test } from 'node:test';
import { OutboxWorker, PluginRegistry } from '../modules/platform';
import { ApiClient, type ApiResult, TestUser } from './api-client';
import { type Computer, call, computer, finishJob } from './share-pair';

// 사람이 예약한 PR을 CI 통과 · 의견 해결 뒤에 서버가 머지한다 (O6c 2026-12-24, docs/허브.md 5y).
// GitHub는 테스트용 API(fake-forge), 앱은 테스트용 허브, AI는 이 테스트가 답한다. 반복 작업은 runJob이 대신 돌린다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;
/** 서버 코드는 src 밖을 가져오지 못해 실행 중에 불러온다 (code-github.api.test.ts와 같다) */
interface FakeForge {
  url: string;
  runs: Map<string, Json[]>;
  pulls: Map<number, { sha: string; merged: boolean; base?: string }>;
  branches: Map<string, string>;
  opinions: Map<number, { threads: Json[]; reviews: Json[]; comments: Json[] }>;
  mergeable: Map<number, 'CONFLICTING' | 'UNKNOWN'>;
  merged: [string, number, string][];
  closed: Set<number>;
  start(): Promise<string>;
  stop(): Promise<void>;
}

const BASE = '/api/p/code-github';
const TOKEN = 'github_plan_only_0123456789';
const mark = randomUUID().slice(0, 6);
const newSha = () => randomUUID().replaceAll('-', '').padEnd(40, '0');

let api: ApiClient;
let owner: TestUser;
let pc: Computer;
let forge: FakeForge;
let writer: Readonly<Record<string, string>>;
const opened: { id: string; chatId: string }[] = [];

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}
const post = (path: string, body: Json = {}) => api.request('POST', path, owner, body);
const drain = async () => {
  const worker = api.service(OutboxWorker);
  for (let i = 0; i < 200 && (await worker.tick()) > 0; i++);
};
/** 방금 올라온 커밋의 검사가 다 뜨기를 기다리는 2분이 지난 뒤 */
const LATER = 3 * 60_000;
async function runJob(
  name: 'ci' | 'follow' | 'review' | 'merge-plan' | 'merge',
  later = 0,
): Promise<void> {
  const registry = api.service(PluginRegistry as unknown as new () => PluginRegistry);
  const job = registry.jobs().find((j) => j.plugin === 'code-github' && j.job.name === name);
  assert.ok(job, `반복 작업 ${name}이 등록됐다`);
  const now = Date.now;
  const clock = mock.method(Date, 'now', () => now() + later);
  await api.service(OutboxWorker).runJob(job);
  clock.mock.restore();
  await drain();
}
const merge = () => runJob('merge', LATER);
const pullOf = async (id: string): Promise<Json> => ok(await api.get(`${BASE}/pulls/${id}`, owner));
/** 반복 작업을 돌리며 기다린다 */
async function until(id: string, want: (pull: Json) => boolean, what: string): Promise<Json> {
  let pull: Json = {};
  for (let i = 0; i < 60; i++) {
    await runJob('ci');
    await runJob('review');
    await runJob('follow');
    pull = await pullOf(id);
    if (want(pull)) return pull;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`${what}: ${JSON.stringify(pull)}`);
}
const patch = (id: string, body: Json) => api.request('PATCH', `${BASE}/pulls/${id}`, owner, body);
const lease = async (chatId: string): Promise<Json | null> => {
  const args = { tools: ['claude'], own_logins: ['claude'], wait_seconds: 0, limit: 10 };
  const { jobs } = await call(api, pc.token, 'next_jobs', args);
  return (jobs as Json[]).find((j) => j.task.payload?.chat?.chatId === chatId) ?? null;
};
/** 회차를 끝낸다 */
async function finish(job: Json): Promise<void> {
  await finishJob(api, pc.token, job, { from: newSha(), to: newSha() });
  await drain();
}
/** 10분 전에 단 말 (조용해진 지 2분이 지났다) */
const word = (body: string, over: Json = {}): Json => ({
  id: randomUUID(),
  body,
  createdAt: new Date(Date.now() - 600_000).toISOString(),
  url: 'https://github.com/me/x/pull/1#r1',
  authorAssociation: 'COLLABORATOR',
  author: { login: 'kim', __typename: 'User' },
  ...over,
});
const thread = (comments: Json[], over: Json = {}): Json => ({
  id: randomUUID(),
  isResolved: false,
  path: 'src/a.ts',
  line: 12,
  originalLine: 10,
  comments,
  ...over,
});

/** 세션 하나와 그 세션이 연 PR */
async function open(
  threads: Json[] = [],
  more: { reviews?: Json[]; comments?: Json[] } = {},
): Promise<{ id: string; chatId: string; sha: string; branch: string; number: number }> {
  const name = `plan-${randomUUID().slice(0, 8)}`;
  const chat = ok(
    await post('/api/chats', {
      requestId: randomUUID(),
      message: `고쳐 줘 ${mark}`,
      target: pc.id,
      workDir: `/work/${name}`,
    }),
    201,
  );
  const chatId = String(chat.id);
  await drain();
  const first = await lease(chatId);
  assert.ok(first, '첫 회차');
  await finish(first);
  const full = `me/${name}`;
  ok(
    await post(`${BASE}/repos`, {
      name,
      url: `https://github.com/${full}`,
      base: 'main',
      setup: '',
      checks: [],
    }),
    200,
  );
  const branch = `moida/${randomUUID().slice(0, 8)}`;
  const sha = newSha();
  forge.branches.set(branch, sha);
  const pull = ok(await post(`${BASE}/pulls`, { repo: full, branch, title: '제목', chatId }));
  assert.deepEqual([pull.review.on, pull.follow.on], [false, false]);
  opened.push({ id: pull.id, chatId });
  forge.opinions.set(pull.number, { threads, reviews: [], comments: [], ...more });
  return { id: pull.id, chatId, sha, branch, number: pull.number };
}
/** 앱이 올리기 부탁에 답한다 */
async function answerPush(
  id: string,
  value: Json | null,
  refused: string | null = null,
): Promise<Json> {
  await until(id, (p) => p.follow.status === 'pushing', '앱에 부탁하기');
  const { branch } = await pullOf(id);
  let ask = await pc.link.next('code.ask');
  // 앞 테스트가 남긴 부탁은 건너뛴다
  while (ask.data.find !== branch) ask = await pc.link.next('code.ask');
  pc.link.send('code.state', { re: ask.id, refused, message: null, value });
  return ask.data;
}
const shipped = (branch: string, head: string): Json => ({
  ship: { branch, head, subject: '고침', ahead: 0, pushed: true, repo: null, base: 'main' },
});
const notices = async (chatId: string): Promise<string[]> => {
  const found = ok(await api.get('/api/notifications', owner));
  return (found.notifications as Json[])
    .filter((n) => n.kind === 'task.chat.ci_follow' && n.link === `/admin/chats/${chatId}`)
    .map((n) => String(n.title));
};

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  await api.useSiteUrl(owner);
  writer = { authorization: `Bearer ${await api.writeDevice(owner, `plan ${mark}`)}` };
  const loaded = require(resolve(process.cwd(), '../../plugins/code-github/server/fake-forge')) as {
    FakeForge: new (token: string) => FakeForge;
  };
  forge = new loaded.FakeForge(TOKEN);
  await forge.start();
  ok(await post('/api/plugins/code-github/enable'));
  ok(
    await api.request('PUT', '/api/plugins/code-github/settings', owner, {
      values: { apiUrl: forge.url },
    }),
  );
  const { tools } = ok(await api.get('/api/external-tools', owner));
  const github =
    (tools as Json[]).find((t) => String(t.url).startsWith('https://api.githubcopilot.com/')) ??
    ok(await post('/api/external-tools/presets/github', { requestId: randomUUID() }), 201);
  ok(
    await post(`/api/external-tools/${github.id}/secret`, {
      version: github.version,
      secret: `Bearer ${TOKEN}`,
    }),
  );
  pc = await computer(api, owner, `머지 예약 ${mark}`, { follows: true });
  ok(
    await post(`/api/hubs/${pc.id}/grants`, { hand: 'files', target: '/work', mode: 'write' }),
    201,
  );
});
after(async () => {
  for (const { id, chatId } of opened)
    await api.request('PATCH', `${BASE}/pulls/${id}`, owner, {
      follow: false,
      followReviews: false,
      chatId,
    });
  // 다음 테스트 파일이 같은 DB에서 GitHub MCP를 스스로 더한다
  const { tools } = ok(await api.get('/api/external-tools', owner));
  for (const { id, url, version } of tools as Json[])
    if (String(url).startsWith('https://api.githubcopilot.com/'))
      assert.equal((await post(`/api/external-tools/${id}/delete`, { version })).status, 204);
  pc.link.close();
  await forge.stop();
  await api.close();
});

/** 예약한 PR을 커밋이 올라오고 later만큼 지난 때로 한 번 본다 */
async function step(id: string, later = LATER): Promise<Json> {
  await runJob('merge-plan', later);
  return pullOf(id);
}
const plan = (id: string, headSha: string, chatId: string) =>
  post(`${BASE}/pulls/${id}/merge-plan`, { headSha, chatId });
const passed = (sha: string, conclusion: string | null = 'success') =>
  forge.runs.set(sha, [
    {
      id: 7,
      name: 'test',
      status: conclusion ? 'completed' : 'in_progress',
      conclusion,
      output: { summary: 'x' },
    },
  ]);
const waits = (pull: Json) => [pull.mergePlan.status, pull.mergePlan.waiting?.for];

describe('머지 예약 (O6c)', () => {
  test('CI와 의견을 기다렸다가 머지하고 알린다. 두 번 눌러도 예약은 하나다', async () => {
    const line = thread([word('고쳐 주세요')]);
    const change = word('바꿔 주세요', { state: 'CHANGES_REQUESTED' });
    const talk = [word('수고하셨어요')];
    const { id, chatId, sha, number } = await open([line], { reviews: [change], comments: talk });
    assert.equal((await pullOf(id)).mergePlan, null);
    passed(sha, null);
    const both = await Promise.all([plan(id, sha, chatId), plan(id, sha, chatId)]);
    for (const got of both) assert.deepEqual(waits(ok(got)), ['waiting', 'checking']);
    const first = await step(id);
    assert.deepEqual(first.mergePlan.waiting, { for: 'opinions', count: 2 });
    line.isResolved = true;
    change.state = 'APPROVED';
    assert.deepEqual(waits(await step(id)), ['waiting', 'ci']);
    passed(sha, 'failure');
    assert.deepEqual(waits(await step(id)), ['waiting', 'ci_failed']);
    passed(sha);
    forge.mergeable.set(number, 'UNKNOWN');
    assert.deepEqual(waits(await step(id)), ['waiting', 'checking']);
    forge.mergeable.delete(number);
    const ready = await step(id);
    assert.deepEqual([ready.status, ready.mergePlan.status], ['merging', 'merging']);
    const late = await post(`${BASE}/pulls/${id}/merge-plan/cancel`);
    assert.deepEqual([late.status, late.json().reason], [409, 'merging']);
    await merge();
    const done = await pullOf(id);
    assert.deepEqual([done.status, done.mergePlan.status], ['merged', 'merged']);
    assert.deepEqual(
      forge.merged.filter(([, n]) => n === number),
      [['squash', number, sha]],
    );
    assert.equal((await notices(chatId)).filter((t) => t.startsWith('PR을 머지했어요')).length, 1);
    const again = await plan(id, sha, chatId);
    assert.deepEqual([again.status, again.json().reason], [409, 'pull_closed']);
  });

  test('머지하기 바로 전에 의견이 달리면 다시 기다리고, 커밋이 올라오면 취소한다', async () => {
    const { id, chatId, sha, number, branch } = await open();
    passed(sha);
    ok(await plan(id, sha, chatId));
    assert.equal((await step(id)).status, 'merging');
    const line = thread([word('잠깐만요')]);
    forge.opinions.get(number)?.threads.push(line);
    await merge();
    const back = await pullOf(id);
    assert.deepEqual([back.status, back.mergePlan.status], ['open', 'waiting']);
    assert.deepEqual((await step(id)).mergePlan.waiting, { for: 'opinions', count: 1 });
    line.isResolved = true;
    assert.equal((await step(id)).status, 'merging');
    const other = newSha();
    passed(other);
    forge.pulls.set(number, { sha: other, merged: false });
    await merge();
    const canceled = await step(id);
    assert.deepEqual(
      [canceled.mergePlan.status, canceled.mergePlan.reason, canceled.headSha],
      ['canceled', 'other_commit', other],
    );
    assert.ok(!forge.merged.some(([, n]) => n === number));
    assert.ok((await notices(chatId)).some((t) => t.startsWith('머지 예약이 취소됐어요')));
    const stale = await plan(id, sha, chatId);
    assert.deepEqual([stale.status, stale.json().reason], [409, 'head_changed']);
    ok(await plan(id, other, chatId));
    assert.equal((await step(id)).status, 'merging');
    await merge();
    const list = ok(await api.get(`${BASE}/pulls?branch=${encodeURIComponent(branch)}`, owner));
    assert.deepEqual(
      (list.pulls as Json[]).map((p) => [p.id, p.status]),
      [[id, 'merged']],
    );
  });

  test('Moda가 고쳐 올린 커밋은 예약을 잇고, 테스트를 고쳤으면 취소한다', async () => {
    const { id, chatId, sha, branch, number } = await open();
    ok(await patch(id, { follow: true, chatId }));
    passed(sha, 'failure');
    ok(await plan(id, sha, chatId));
    await until(id, (p) => p.follow.status === 'fixing', '세션에 넣기');
    assert.deepEqual(waits(await step(id)), ['waiting', 'fixing']);
    await finish((await lease(chatId)) as Json);
    const next = newSha();
    await answerPush(id, shipped(branch, next));
    // 앱은 올렸고 서버는 아직 적지 않았다
    forge.pulls.set(number, { sha: next, merged: false });
    passed(next, 'failure');
    assert.deepEqual(waits(await step(id)), ['waiting', 'fixing']);
    await until(id, (p) => p.headSha === next, '올림');
    passed(next);
    assert.deepEqual(waits(await step(id, 0)), ['waiting', 'ci'], '방금 올라온 커밋은 2분');
    assert.equal((await step(id)).status, 'merging');
    await merge();
    assert.deepEqual(forge.merged.at(-1), ['squash', number, next]);

    const held = await open();
    ok(await patch(held.id, { follow: true, chatId: held.chatId }));
    passed(held.sha, 'failure');
    ok(await plan(held.id, held.sha, held.chatId));
    await until(held.id, (p) => p.follow.status === 'fixing', '세션에 넣기');
    await finish((await lease(held.chatId)) as Json);
    await answerPush(held.id, null, 'needs_person');
    const pull = await until(held.id, (p) => p.follow.status === 'held', '사람을 기다림');
    assert.deepEqual([pull.mergePlan.status, pull.mergePlan.reason], ['canceled', 'held']);
    const early = await plan(held.id, held.sha, held.chatId);
    assert.deepEqual([early.status, early.json().reason], [409, 'held']);
  });

  test('충돌 · 닫힘 · 읽지 못함 · 이어 고치기 멈춤 · 7일은 취소. CI가 없으면 2분 뒤 머지', async () => {
    const ends = async (change: (at: Json) => unknown, reason: string, later?: number) => {
      const made = await open();
      passed(made.sha);
      ok(await plan(made.id, made.sha, made.chatId));
      await change(made);
      const pull = await step(made.id, later);
      assert.deepEqual([pull.status, pull.mergePlan.reason], ['open', reason]);
    };
    await ends((p) => forge.mergeable.set(p.number, 'CONFLICTING'), 'conflict');
    await ends((p) => forge.closed.add(p.number), 'closed');
    await ends((p) => {
      const pull = forge.pulls.get(p.number);
      if (pull) pull.base = 'develop';
    }, 'other_base');
    await ends((p) => forge.opinions.delete(p.number), 'unreadable');
    await ends(() => null, 'expired', 8 * 24 * 60 * 60_000);
    await ends(async (p) => {
      ok(await patch(p.id, { followReviews: true, chatId: p.chatId }));
      const kept = forge.opinions.get(p.number) as {
        threads: Json[];
        reviews: Json[];
        comments: Json[];
      };
      forge.opinions.delete(p.number);
      await runJob('review');
      forge.opinions.set(p.number, kept);
    }, 'stopped');

    const { id, chatId, sha } = await open();
    ok(await plan(id, sha, chatId));
    assert.deepEqual(waits(await step(id, 0)), ['waiting', 'ci']);
    assert.equal((await step(id)).status, 'merging');
  });

  test('예약하면 기다리던 승인은 거두고, 취소는 알리지 않는다', async () => {
    const { id, chatId, sha } = await open();
    const { version } = ok(await api.get(`/api/chats/${chatId}`, owner)).chat;
    const more = { requestId: randomUUID(), message: '머지 승인을 올려 줘', version };
    ok(await post(`/api/chats/${chatId}/messages`, more), 201);
    await drain();
    const job = (await lease(chatId)) as Json;
    const asked = await call(api, job.run_token, 'request_approval', {
      request_id: randomUUID(),
      action: 'code.pr.merge',
      target_kind: 'pull_request',
      target_id: id,
      target_version: (await pullOf(id)).version,
      note: '머지',
    });
    assert.ok(asked.approval_id, JSON.stringify(asked));
    ok(await plan(id, sha, chatId));
    const approval = ok(await api.get(`/api/approvals/${asked.approval_id}`, owner));
    assert.equal(approval.status, 'cancelled');
    const canceled = ok(await post(`${BASE}/pulls/${id}/merge-plan/cancel`));
    assert.deepEqual(
      [canceled.mergePlan.status, canceled.mergePlan.reason],
      ['canceled', 'person'],
    );
    ok(await post(`${BASE}/pulls/${id}/merge-plan/cancel`));
    assert.ok(!(await notices(chatId)).some((t) => t.startsWith('머지 예약')));
  });

  test('관리자만 예약 · 취소한다. Moda의 도구에는 없다', async () => {
    const { id, chatId, sha } = await open();
    const path = `${BASE}/pulls/${id}/merge-plan`;
    const { user: member } = await api.joinMember(owner, `민지 ${mark}`);
    for (const [who, headers] of [
      [TestUser.visitor, {}],
      [TestUser.visitor, writer],
      [member, {}],
    ] as const) {
      const as = (at: string, body: Json) => api.request('POST', at, who, body, headers);
      assert.equal((await as(path, { headSha: sha, chatId })).status, 403);
      assert.equal((await as(`${path}/cancel`, {})).status, 403);
    }
    assert.equal((await pullOf(id)).mergePlan, null);
    assert.equal((await post(path, { chatId })).status, 400);
    assert.equal((await plan(randomUUID(), sha, chatId)).status, 404);
    const listed = await api.mcp(pc.token, 'tools/list', {});
    assert.ok(!listed.text.includes('merge_plan') && !listed.text.includes('merge-plan'));
  });
});
