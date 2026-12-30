import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { type Computer, call as callTool, computer } from '../../../testing/share-pair';
import { OutboxWorker } from '../../platform';

// 세션 이어받기 (O5c 2026-12-23, docs/팀.md 8장): 원본은 그대로 두고, 정한 회차까지의 이야기를 자료로 붙인 내 새 세션을 연다.
// 코드는 원격에 올라간 것만 옮기고, 남의 컴퓨터에서는 빠진 것의 수만 본다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;
type Who = { user: TestUser; pc: Computer };

const REPO = 'github.com/team/pay';
const DIR = '/work/pay';
const mark = randomUUID().slice(0, 6);

let api: ApiClient;
let admin: Who;
let minsu: Who;
let minsuId: string;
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
    ...body,
  });
const jobs = async (who: Who): Promise<Json[]> => {
  const args = { tools: ['claude'], own_logins: ['claude'], wait_seconds: 0, limit: 10 };
  return (await call(who.pc.token, 'next_jobs', args)).jobs as Json[];
};
/** 그 대화의 회차를 빌린다 */
const lease = async (who: Who, chatId: string): Promise<Json> => {
  for (let i = 0; i < 60; i += 1) {
    const job = (await jobs(who)).find((j) => j.task.payload?.chat?.chatId === chatId);
    if (job) return job;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('회차를 빌리지 못했다');
};
const finish = async (who: Who, job: Json, text: string): Promise<void> => {
  const got = await call(who.pc.token, 'submit_result', {
    task_id: job.task.id,
    request_id: randomUUID(),
    status: 'done',
    result: { text },
  });
  assert.ok(!got.error, JSON.stringify(got));
};
/** 말 하나와 답 하나를 끝낸다 */
const turn = async (who: Who, chatId: string, message: string, answer: string): Promise<void> => {
  const { chat } = ok(await api.get(`/api/chats/${chatId}`, who.user));
  const body = { requestId: randomUUID(), version: chat.version, message };
  ok(await post(`/api/chats/${chatId}/messages`, who, body), 201);
  await finish(who, await lease(who, chatId), answer);
};
const history = (job: Json): Json[] => job.task.payload.chat.history;
const said = (job: Json): string => JSON.stringify(history(job));

/** 카드를 부르고, 그 사이 원본의 컴퓨터가 답한다 */
async function card(who: Who, query: string, from: Who, ship: Json, changed: number) {
  const asking = api.get(`/api/takeover?${query}`, who.user);
  const look = await from.pc.link.next('repo.look');
  from.pc.link.send('repo.state', {
    re: look.id,
    git: true,
    reason: null,
    branch: ship.branch,
    branches: [ship.branch, '비밀-브랜치'],
    changed,
    ahead: 0,
    ship,
  });
  return { look: look.data as Json, card: ok(await asking) };
}

before(async () => {
  api = await ApiClient.start();
  const owner = await api.signIn();
  await api.useSiteUrl(owner);
  const joined = await api.joinMember(owner, '민수');
  minsuId = joined.id;
  const on = { takes: true, parts: true };
  admin = { user: owner, pc: await computer(api, owner, `이어 관리자 ${mark}`, on) };
  minsu = { user: joined.user, pc: await computer(api, joined.user, `이어 민수 ${mark}`, on) };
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

describe('세션 이어받기 (GET /api/takeover · POST /api/chats takeover)', () => {
  let source: string;

  before(async () => {
    source = String(ok(await open(minsu, { message: '결제 고쳐 줘', workDir: DIR }), 201).id);
    await finish(minsu, await lease(minsu, source), '원인은 시간대예요');
    await turn(minsu, source, '두 번째 말', '두 번째 답');
  });

  test('방문자 · write 기기는 읽지 못한다', async () => {
    const device = { authorization: `Bearer ${await api.writeDevice(admin.user, `이어 ${mark}`)}` };
    for (const headers of [{}, device])
      for (const path of ['/api/takeover', '/api/takeover/links']) {
        const url = `${path}?chatId=${source}`;
        const res = await api.request('GET', url, TestUser.visitor, undefined, headers);
        assert.ok([401, 403].includes(res.status), res.text);
      }
    assert.equal((await api.get('/api/takeover', admin.user)).status, 400);
    const both = `/api/takeover?chatId=${source}&sessionId=${randomUUID()}`;
    assert.equal((await api.get(both, admin.user)).status, 400);
    assert.equal((await api.get(`/api/takeover?chatId=${randomUUID()}`, admin.user)).status, 404);
  });

  test('카드: 회차 · 저장소 · 빠지는 것의 수. 파일 이름 · 경로 · 다른 브랜치는 없다', async () => {
    const ship = { remote: REPO, branch: 'feat/pay', pushed: true, ahead: 2 };
    const got = await card(admin, `chatId=${source}`, minsu, ship, 3);
    assert.deepEqual(got.look, { path: DIR, base: null, ship: { branch: null } });
    const { turns, code, ...head } = got.card;
    assert.deepEqual(head, {
      chatId: source,
      sessionId: null,
      title: '결제 고쳐 줘',
      ownerId: minsuId,
      working: false,
      last: 2,
      go: null,
    });
    assert.deepEqual(
      (turns as Json[]).map((t) => [t.n, t.ask, t.done]),
      [
        [1, '결제 고쳐 줘', true],
        [2, '두 번째 말', true],
      ],
    );
    assert.deepEqual(code, {
      hubId: minsu.pc.id,
      folder: 'pay',
      branch: 'feat/pay',
      repo: REPO,
      state: 'part',
      commits: 2,
      files: 3,
    });
    assert.ok(!JSON.stringify(got.card).includes(DIR));
    assert.ok(!JSON.stringify(got.card).includes('비밀-브랜치'));
    const none = { remote: REPO, branch: 'feat/pay', pushed: false, ahead: 5 };
    assert.equal((await card(admin, `chatId=${source}`, minsu, none, 0)).card.code.state, 'none');
  });

  test('새 세션은 내 것이다: 앞 이야기는 자료로, 그 뒤 회차는 들어오지 않는다', async () => {
    const mine = ok(await open(admin, { takeover: { chatId: source, turn: 1 } }), 201);
    assert.equal(mine.ownerId, null);
    const job = await lease(admin, mine.id);
    assert.ok(!said(job).includes(mark), '내 말은 할 일로만 간다');
    assert.deepEqual(
      history(job).map((l) => [l.from, l.text]),
      [
        [
          'taken',
          `민수의 세션 「결제 고쳐 줘」을 1회차까지 이어받음. 1~1회차는 chat_read(chat_id ${source})로 읽음`,
        ],
        ['taken-owner', '민수: 결제 고쳐 줘'],
        ['taken-agent', '원인은 시간대예요'],
      ],
    );
    await finish(admin, job, '이어서 했어요');

    // 원본이 더 나아가도 섞이지 않고, 내 회차가 뒤에 이어진다
    await turn(minsu, source, '세 번째 말', '세 번째 답');
    const { chat } = ok(await api.get(`/api/chats/${mine.id}`, admin.user));
    const more = { requestId: randomUUID(), version: chat.version, message: '하나 더' };
    ok(await post(`/api/chats/${mine.id}/messages`, admin, more), 201);
    const next = await lease(admin, mine.id);
    assert.deepEqual(
      history(next).map((l) => l.from),
      ['taken', 'taken-owner', 'taken-agent', 'owner', 'agent'],
    );
    assert.ok(!said(next).includes('두 번째') && !said(next).includes('세 번째'));
    await finish(admin, next, '했어요');

    // 원본은 그대로 민수의 것이고, 서로 이어진 줄이 보인다
    const links = ok(await api.get(`/api/takeover/links?chatId=${source}`, minsu.user));
    assert.equal(links.from, null);
    assert.deepEqual(links.by, [
      { chatId: mine.id, sessionId: null, title: mine.title, ownerId: null, turn: 1 },
    ]);
    const from = ok(await api.get(`/api/takeover/links?chatId=${mine.id}`, admin.user)).from;
    const line = { chatId: source, sessionId: null, title: '결제 고쳐 줘', ownerId: minsuId };
    assert.deepEqual(from, { ...line, turn: 1 });
  });

  test('끝나지 않은 회차 · 없는 회차는 422, 없는 세션은 404', async () => {
    const busy = ok(await open(minsu, { message: '도는 중' }), 201);
    const tries = [
      [{ chatId: busy.id, turn: 1 }, 422, 'turn_open'],
      [{ chatId: source, turn: 99 }, 422, 'turn_missing'],
      [{ chatId: randomUUID(), turn: 1 }, 404, undefined],
      [{ sessionId: randomUUID(), turn: 1 }, 404, undefined],
    ] as const;
    for (const [takeover, status, reason] of tries) {
      const res = await open(admin, { takeover });
      assert.deepEqual([res.status, res.json().reason], [status, reason], res.text);
    }
    assert.equal((await open(admin, { takeover: { turn: 1 } })).status, 400);
    await finish(minsu, await lease(minsu, busy.id), '끝');
  });

  test('팀원은 자기 컴퓨터로만 이어받고, 그 일은 그 사람의 앱만 빌린다', async () => {
    const theirs = ok(await open(admin, { message: `관리자 일 ${mark}` }), 201);
    await finish(admin, await lease(admin, theirs.id), '끝');
    const takeover = { chatId: theirs.id, turn: 1 };
    const none = await open(minsu, { takeover, target: undefined });
    assert.deepEqual([none.status, none.json().reason], [422, 'team_needs_computer']);
    assert.equal((await open(minsu, { takeover, target: admin.pc.id })).status, 403);
    const mine = ok(await open(minsu, { takeover }), 201);
    assert.equal(mine.ownerId, minsuId);
    assert.ok(!(await jobs(admin)).some((j) => j.task.payload?.chat?.chatId === mine.id));
    await finish(minsu, await lease(minsu, mine.id), '끝');
  });

  test('세 번 이어받아도 처음 세션까지 거슬러 붙는다. 저마다 정한 회차까지만', async () => {
    const step = async (who: Who, chatId: string, n: number, answer: string) => {
      const next = ok(await open(who, { takeover: { chatId, turn: n } }), 201);
      const job = await lease(who, next.id);
      await finish(who, job, answer);
      return { id: String(next.id), job };
    };
    const one = await step(admin, source, 2, '첫째 답');
    const two = await step(minsu, one.id, 1, '둘째 답');
    const three = await step(admin, two.id, 1, '셋째 답');
    const lines = history(three.job);
    assert.deepEqual(
      lines.filter((l) => l.from === 'taken').map((l) => /을 (\d)회차까지/.exec(l.text)?.[1]),
      ['2', '1', '1'],
    );
    assert.deepEqual(
      lines.filter((l) => l.from === 'taken-agent').map((l) => l.text),
      ['원인은 시간대예요', '두 번째 답', '첫째 답', '둘째 답'],
    );
    assert.ok(!said(three.job).includes('세 번째'));
  });

  test('코드: 원격의 브랜치를 받아 새 브랜치로 시작하라고 내 앱에 맡긴다', async () => {
    const copy = { from: 'feat/pay', fetch: true, repo: REPO };
    const takeover = { chatId: source, turn: 2 };
    const same = await open(admin, {
      takeover,
      workDir: DIR,
      copy: { ...copy, branch: 'feat/pay' },
    });
    assert.deepEqual([same.status, same.json().reason], [422, 'branch_invalid'], same.text);
    const noFrom = await open(admin, { takeover, workDir: DIR, copy: { fetch: true } });
    assert.equal(noFrom.status, 400);
    const mine = ok(await open(admin, { takeover, workDir: DIR, copy }), 201);
    const { data } = await admin.pc.link.next('workspace.make');
    assert.deepEqual(
      [data.source, data.from, data.fetch, data.repo],
      [DIR, 'feat/pay', true, REPO],
    );
    assert.match(data.branch, /^moida\//);
    admin.pc.link.send('workspace.state', {
      workspaceId: data.workspaceId,
      re: null,
      state: 'ready',
      path: `/work/copies/${mark}`,
      base: 'a'.repeat(40),
      error: null,
      refused: null,
    });
    const job = await lease(admin, mine.id);
    assert.equal(job.task.payload.chat.workDir, `/work/copies/${mark}`);
    await finish(admin, job, '끝');
  });

  test('같은 저장소의 폴더가 먼저 나온다', async () => {
    const asking = api.get(`/api/hubs/${admin.pc.id}/folders?repo=${REPO}`, admin.user);
    const answers = { [DIR]: true, '/work': false } as Record<string, boolean>;
    const serve = async () => {
      for (;;) {
        const look = await admin.pc.link.next('repo.look', 800).catch(() => null);
        if (!look) return;
        assert.deepEqual(look.data.repo, REPO);
        admin.pc.link.send('repo.state', {
          re: look.id,
          git: false,
          reason: null,
          branch: null,
          branches: [],
          changed: 0,
          ahead: 0,
          same: answers[look.data.path] ?? false,
        });
      }
    };
    const serving = serve();
    const { folders } = ok(await asking);
    assert.deepEqual([folders[0].path, folders[0].same], [DIR, true]);
    assert.ok((folders as Json[]).slice(1).every((f) => f.same === false));
    const plain = ok(await api.get(`/api/hubs/${admin.pc.id}/folders`, admin.user));
    assert.ok((plain.folders as Json[]).every((f) => f.same === null));
    await serving;
  });

  test('옛 앱: 코드는 받아 오지 못하고(409 old_app) 이야기만은 된다. 꺼진 컴퓨터는 확인하지 못함', async () => {
    const old = { ...admin, pc: await computer(api, admin.user, `옛 앱 ${mark}`) };
    const grant = { hand: 'files', target: '/work', mode: 'write' };
    ok(await post(`/api/hubs/${old.pc.id}/grants`, admin, grant), 201);
    const takeover = { chatId: source, turn: 1 };
    const copy = { from: 'feat/pay', fetch: true, repo: REPO };
    const no = await open(old, { takeover, workDir: DIR, copy });
    assert.deepEqual([no.status, no.json().reason], [409, 'old_app'], no.text);
    const story = ok(await open(old, { takeover, workDir: DIR }), 201);
    await finish(old, await lease(old, story.id), '끝');
    // 원본의 컴퓨터가 옛 앱이면 묻지 않는다
    const seen = ok(await api.get(`/api/takeover?chatId=${story.id}`, minsu.user));
    assert.deepEqual([seen.code.state, seen.code.repo], ['unknown', null]);
    old.pc.link.close();
  });

  test('사람이 직접 쓴 Claude Code 세션도 이어받는다. 원본의 회차는 자동으로 붙지 않는다', async () => {
    const sessionId = randomUUID();
    const rec = (role: 'user' | 'assistant', text: string, i: number) =>
      JSON.stringify({
        type: role,
        uuid: randomUUID(),
        sessionId,
        cwd: DIR,
        gitBranch: 'feat/cli',
        version: '2.1.300',
        timestamp: `2026-12-20T00:0${i}:00Z`,
        message: { role, content: role === 'user' ? text : [{ type: 'text', text }] },
      });
    const lines = [
      rec('user', `정산${mark} 표 만들기`, 0),
      rec('assistant', '표를 만들었어요', 1),
      rec('user', `정산${mark} 나중 말`, 2),
      rec('assistant', '나중 답', 3),
    ];
    const pushed = await call(minsu.pc.token, 'session_push', {
      request_id: randomUUID(),
      tool: 'claude_code',
      file_key: `projects/-w/${sessionId}.jsonl`,
      from_byte: 0,
      data: Buffer.from(lines.map((l) => `${l}\n`).join('')).toString('base64'),
    });
    const id = String(pushed.sessionId);
    const ship = { remote: REPO, branch: 'feat/cli', pushed: true, ahead: 0 };
    const got = await card(admin, `sessionId=${id}`, minsu, ship, 0);
    assert.deepEqual(got.look.ship, { branch: 'feat/cli' });
    assert.deepEqual([got.card.ownerId, got.card.last, got.card.working], [minsuId, 2, false]);
    assert.deepEqual([got.card.code.state, got.card.code.branch], ['ready', 'feat/cli']);

    const mine = ok(await open(admin, { takeover: { sessionId: id, turn: 1 } }), 201);
    const job = await lease(admin, mine.id);
    assert.deepEqual(
      history(job)
        .slice(1)
        .map((l) => [l.from, l.text]),
      [
        ['taken-owner', `민수: 정산${mark} 표 만들기`],
        ['taken-agent', '표를 만들었어요'],
      ],
    );
    const plan = await call(job.run_token, 'session_plan', { request: `정산${mark} 이어서` });
    assert.ok(!plan.error, JSON.stringify(plan));
    assert.ok(!JSON.stringify(plan.picks).includes(id), '이어받은 세션의 뒤 회차');
    const cards = await call(job.run_token, 'session_cards', { request: `정산${mark} 이어서` });
    assert.ok(!cards.error, JSON.stringify(cards));
    assert.ok(!JSON.stringify(cards).includes(id));
    await finish(admin, job, '끝');
    const { by } = ok(await api.get(`/api/takeover/links?sessionId=${id}`, minsu.user));
    assert.deepEqual([by.length, by[0].chatId], [1, mine.id]);
    const { from } = ok(await api.get(`/api/takeover/links?chatId=${mine.id}`, admin.user));
    assert.deepEqual([from.sessionId, from.ownerId, from.turn], [id, minsuId, 1]);
  });

  test('내보낸 사람의 세션도 이어받는다', async () => {
    const res = await post(`/api/members/${minsuId}/remove`, admin);
    assert.ok([200, 201].includes(res.status), res.text);
    const seen = ok(await api.get(`/api/takeover?chatId=${source}`, admin.user));
    assert.equal(seen.code.state, 'unknown');
    const mine = ok(await open(admin, { takeover: { chatId: source, turn: 2 } }), 201);
    const job = await lease(admin, mine.id);
    assert.match(history(job)[0]?.text ?? '', /민수의 세션/);
    await finish(admin, job, '끝');
  });
});
