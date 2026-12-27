import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { TestHub } from '../../../testing/hub-app';

// 할 일 카드 (2026-12-27, docs/허브.md 8q장): Moda의 회차는 카드를 만들고 덧붙이기만 하고,
// 사람이 시작을 누르면 카드에 보이는 것만 받은 새 대화 하나가 열린다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let member: TestUser;
let hub: TestHub;
let hubId: string;
let token: string;
const NAME = '할 일 카드 노트북';
const FOLDER = '/Users/me/code/shop';

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

async function call(as: string, name: string, args: Json): Promise<Json> {
  const json = (await api.mcp(as, 'tools/call', { name, arguments: args })).json() as Json;
  return json.result ?? json;
}

async function lease(chatId: string): Promise<Json> {
  for (let i = 0; i < 50; i++) {
    const result = await call(token, 'next_jobs', {
      wait_seconds: 0,
      limit: 10,
      tools: ['claude'],
    });
    const { jobs } = result.structuredContent as { jobs: Json[] };
    const mine = jobs.find((j) => j.task.payload?.chat?.chatId === chatId);
    // 앞 시험이 시작해 둔 일은 끝내 자리를 비운다
    for (const job of jobs) if (job !== mine) await finish(job);
    if (mine) return mine;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('일이 오지 않았다');
}

/** 그 컴퓨터의 폴더에서 일하는 대화와 그 회차의 작업 토큰 */
async function letters(workDir: string | null = FOLDER): Promise<{ chatId: string; job: Json }> {
  const body = { requestId: randomUUID(), message: '쪽지를 읽어줘', target: hubId, workDir };
  const chatId = ok(await api.request('POST', '/api/chats', owner, body), 201).id;
  return { chatId, job: await lease(chatId) };
}

const COUPON = {
  title: '만료된 쿠폰을 결제에서 막기',
  detail: '만료일이 지난 쿠폰이면 결제 전에 알린다',
  sources: [{ who: '김서연', title: '쿠폰 문의' }],
  places: [{ path: 'src/coupon.ts', line: 12 }],
};

async function offer(job: Json, cards: Json[]): Promise<Json[]> {
  const result = await call(job.run_token, 'todo_offer', { cards });
  assert.ok(result.structuredContent && !result.isError, JSON.stringify(result));
  return result.structuredContent.cards;
}

const cardsOf = async (chatId: string, as = owner): Promise<Json[]> =>
  ok(await api.get(`/api/todo-cards?chatId=${chatId}`, as)).cards;

const start = (card: Json, body: Json = {}, as = owner) =>
  api.request('POST', `/api/todo-cards/${card.id}/start`, as, { version: card.version, ...body });

const act = (card: Json, action: string, as = owner) =>
  api.request('PATCH', `/api/todo-cards/${card.id}`, as, { version: card.version, action });

/** 끝내야 이 컴퓨터가 다음 일을 빌린다 (동시에 하는 일의 수) */
const finish = (job: Json) =>
  call(token, 'submit_result', {
    task_id: job.task.id,
    request_id: randomUUID(),
    status: 'done',
    result: { text: '끝냈어요' },
  });

/** 앱의 "Moda 일" 탭이 읽는 카드 */
async function appCards(as: string): Promise<Json[]> {
  const result = await call(as, 'todo_cards', {});
  assert.ok(result.structuredContent && !result.isError, JSON.stringify(result));
  return result.structuredContent.cards;
}

async function one(chatId: string): Promise<Json> {
  const [card] = await cardsOf(chatId);
  assert.ok(card);
  return card;
}

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  await api.useSiteUrl(owner);
  const key = { token: `sk-ant-oat01-${randomUUID()}` };
  ok(await api.request('PUT', '/api/ai/claude/token', owner, key));
  ({ user: member } = await api.joinMember(owner, '카드 보는 팀원'));
  token = await TestHub.device(api, owner, NAME);
  hub = await TestHub.ready(api, token, { name: NAME });
  hubId = (ok(await api.get('/api/hubs', owner)).hubs as Json[]).find((h) => h.name === NAME)?.id;
  const grant = { hand: 'files', target: '/Users/me/code', mode: 'write' };
  ok(await api.request('POST', `/api/hubs/${hubId}/grants`, owner, grant), 201);
  await call(token, 'next_jobs', { wait_seconds: 0, tools: ['claude'] });
});

after(() => {
  hub.close();
  return api.close();
});

describe('할 일 카드 (8q장)', () => {
  test('회차가 카드를 만든다: 다시 불러도 한 장이고, 같은 일의 새 글은 덧붙는다', async () => {
    const { chatId, job } = await letters();
    const [made] = await offer(job, [COUPON]);
    const [again] = await offer(job, [COUPON]);
    assert.equal(again?.id, made?.id);
    const more = {
      add_to: made?.id,
      title: '바꾸려는 제목',
      detail: '월요일까지 필요하다',
      sources: [{ who: '이도현', title: '쿠폰 급해요' }, ...COUPON.sources],
    };
    assert.equal((await offer(job, [more]))[0]?.added, true);
    await offer(job, [more]);

    await finish(job);
    const cards = await cardsOf(chatId);
    assert.equal(cards.length, 1);
    const card = cards[0] as Json;
    assert.equal(card.title, COUPON.title, '처음 적은 할 일은 그대로다');
    assert.deepEqual(
      card.sources.map((s: Json) => s.who),
      ['김서연', '이도현'],
    );
    assert.deepEqual(
      card.notes.map((n: Json) => n.text),
      ['월요일까지 필요하다'],
    );
    assert.deepEqual([card.stage, card.folder, card.hubId], ['ready', FOLDER, hubId]);
  });

  test('시작하면 카드에 보이는 것만 받은 새 대화 하나가 그 폴더에서 열린다', async () => {
    const { chatId, job } = await letters();
    await offer(job, [COUPON]);
    await finish(job);
    const card = await one(chatId);
    const both = await Promise.all([start(card), start(card)]);
    const ids = both.map((r) => ok(r).startedChatId);
    assert.equal(ids[0], ids[1], '두 번 눌러도 대화는 하나');
    assert.notEqual(ids[0], chatId);

    const { chat, turns } = ok(await api.get(`/api/chats/${ids[0]}`, owner));
    assert.equal(chat.title, COUPON.title);
    assert.equal(chat.workDir, FOLDER);
    assert.equal(turns[0].pull, 'todo');
    const work = await lease(ids[0]);
    const { payload } = work.task;
    const instruction = String(work.instruction);
    assert.equal(payload.chat.via, 'service', '남의 글에서 나온 말이라 관리자의 말로 치지 않는다');
    for (const seen of [COUPON.detail, 'src/coupon.ts:12', '김서연 · 쿠폰 문의'])
      assert.ok(instruction.includes(seen), seen);

    // 상태는 시작한 대화에서 나온다. 그 대화에서도 같은 카드가 보인다
    assert.equal((await one(ids[0])).stage, 'doing');
    await finish(work);
    const check = await one(chatId);
    assert.equal(check.stage, 'check', '끝남은 사람이 정한다');
    ok(await act(check, 'finish'));
    const ended = await one(chatId);
    assert.equal(ended.stage, 'done');
    ok(await act(ended, 'reopen'));
    assert.equal((await one(chatId)).stage, 'check');
  });

  test('저장소면 사본에서 시작하고, 권한이 없는 폴더면 시작하지 않는다', async () => {
    const { chatId, job } = await letters(null);
    await offer(job, [COUPON]);
    await finish(job);
    const card = await one(chatId);
    assert.equal(card.folder, null);
    const refused = await start(card, { folder: '/Users/me/secret' });
    assert.equal(refused.status, 422, refused.text);
    assert.equal(refused.json().reason, 'work_dir_not_granted');
    assert.equal((await one(chatId)).stage, 'ready');

    const { startedChatId } = ok(await start(card, { folder: FOLDER, copy: true }));
    const { chat } = ok(await api.get(`/api/chats/${startedChatId}`, owner));
    assert.equal(chat.workDir, FOLDER);
    assert.ok(chat.copy, '사본에서 일한다');
    assert.equal((await one(chatId)).folder, FOLDER, '고른 폴더를 카드가 기억한다');
  });

  test('안 함은 되돌릴 수 있고, 시작한 대화를 휴지통에 보내면 다시 시작할 수 있다', async () => {
    const { chatId, job } = await letters();
    await offer(job, [COUPON]);
    ok(await act(await one(chatId), 'drop'));
    const dropped = await one(chatId);
    assert.equal(dropped.stage, 'dropped');
    assert.equal((await start(dropped)).status, 409);
    const late = await call(job.run_token, 'todo_offer', {
      cards: [{ add_to: dropped.id, detail: '다시 부탁' }],
    });
    assert.ok(late.isError, '안 하기로 한 카드에는 덧붙이지 않는다');
    await finish(job);
    ok(await act(dropped, 'reopen'));

    const first = ok(await start(await one(chatId))).startedChatId;
    const { chat } = ok(await api.get(`/api/chats/${first}`, owner));
    ok(await api.request('POST', `/api/chats/${first}/trash`, owner, { version: chat.version }));
    const card = await one(chatId);
    assert.deepEqual([card.stage, card.startedChatId], ['ready', null]);
    const second = ok(await start(card)).startedChatId;
    assert.notEqual(second, first);
    assert.equal((await start({ ...card, version: 1 })).status, 200, '이미 시작했으면 그대로');
  });

  test('팀원은 보기만 하고, 다른 대화의 카드에는 덧붙이지 못한다', async () => {
    const { chatId, job } = await letters();
    await offer(job, [COUPON]);
    await finish(job);
    const [card] = await cardsOf(chatId, member);
    assert.ok(card);
    assert.equal((await start(card, {}, member)).status, 403);
    assert.equal((await act(card, 'drop', member)).status, 403);
    assert.equal((await api.get('/api/todo-cards', TestUser.visitor)).status, 403);

    const other = await letters();
    const crossed = await call(other.job.run_token, 'todo_offer', {
      cards: [{ add_to: card.id, detail: '끼워 넣기' }],
    });
    assert.ok(crossed.isError);
    await finish(other.job);
    const open = ok(await api.get('/api/todo-cards', owner)).cards as Json[];
    assert.ok(open.some((c) => c.id === card.id));
    // 낡은 화면에서 누르면 409, 모르는 동작은 400
    assert.equal((await act({ ...card, version: 99 }, 'drop')).status, 409);
    assert.equal((await act(card, 'delete')).status, 400);
  });

  test('Moida 앱: 그 컴퓨터의 자기 카드를 보고 시작 · 끝냄을 누른다. 두 번 눌러도 대화는 하나 (3b)', async () => {
    const { chatId, job } = await letters();
    await offer(job, [COUPON]);
    await finish(job);
    const { id } = await one(chatId);
    const seen = async () => (await appCards(token)).find((c) => c.card_id === id);
    const card = (await seen()) as Json;
    assert.deepEqual([card.title, card.stage, card.chat_id], [COUPON.title, 'ready', null]);
    assert.deepEqual(card.sources, COUPON.sources);

    const press = { card_id: id, version: card.version, copy: true };
    const [first, second] = await Promise.all([
      call(token, 'todo_start', press),
      call(token, 'todo_start', press),
    ]);
    const started = first.structuredContent?.chat_id;
    assert.ok(started, JSON.stringify(first));
    assert.equal(second.structuredContent?.chat_id, started);
    const { chat } = ok(await api.get(`/api/chats/${started}`, owner));
    assert.equal(chat.workDir, FOLDER);
    assert.ok(chat.copy, '사본에서 일한다');
    assert.equal(chat.targetHubId, hubId);

    const doing = (await seen()) as Json;
    assert.deepEqual([doing.stage, doing.chat_id], ['doing', started]);
    const stale = { card_id: id, version: card.version, action: 'finish' };
    assert.ok((await call(token, 'todo_act', stale)).isError, '낡은 화면에서 누른 것');
    const done = await call(token, 'todo_act', { ...stale, version: doing.version });
    assert.ok(!done.isError, JSON.stringify(done));
    assert.equal(await seen(), undefined, '끝난 카드는 앱에 남지 않는다');
  });

  test('앱에서도 쓰기 권한이 없는 폴더에서는 시작하지 않고, 안 함은 되돌릴 수 있다', async () => {
    const { chatId, job } = await letters(null);
    await offer(job, [COUPON]);
    await finish(job);
    const { id, version } = await one(chatId);
    const secret = { card_id: id, version, folder: '/Users/me/secret', copy: true };
    assert.ok((await call(token, 'todo_start', secret)).isError);
    const dropped = await call(token, 'todo_act', { card_id: id, version, action: 'drop' });
    assert.equal((await one(chatId)).stage, 'dropped');
    const back = { card_id: id, version: dropped.structuredContent.version, action: 'reopen' };
    assert.ok(!(await call(token, 'todo_act', back)).isError);
    assert.equal((await one(chatId)).stage, 'ready');
  });

  test('Moda의 작업 토큰 · 맡기기만 하는 기기는 누르는 도구를 보지도 부르지도 못한다', async () => {
    const { chatId, job } = await letters();
    await offer(job, [COUPON]);
    const { id, version } = await one(chatId);
    const other = await api.connectDevice(owner, '카드 못 누르는 도구');
    for (const as of [job.run_token, other]) {
      const { tools } = ((await api.mcp(as, 'tools/list')).json() as Json).result;
      const names = (tools as Json[]).map((t) => t.name);
      for (const name of ['todo_cards', 'todo_start', 'todo_act']) {
        assert.ok(!names.includes(name), name);
        const args = name === 'todo_cards' ? {} : { card_id: id, version, action: 'finish' };
        const refused = await call(as, name, args);
        assert.ok(refused.isError || refused.error, JSON.stringify(refused));
      }
    }
    await finish(job);
    assert.equal((await one(chatId)).stage, 'ready');
  });

  test('다른 컴퓨터의 앱 · 팀원의 앱에는 보이지 않고 누를 수도 없다. 연결 전인 앱은 빈 목록', async () => {
    const { chatId, job } = await letters();
    await offer(job, [COUPON]);
    await finish(job);
    const { id, version } = await one(chatId);
    const apps = [
      await TestHub.device(api, owner, '카드 없는 노트북'),
      await TestHub.device(api, member, '팀원의 카드 노트북'),
    ];
    for (const [n, as] of apps.entries()) {
      assert.deepEqual(await appCards(as), []);
      const early = await call(as, 'todo_start', { card_id: id, version });
      assert.ok(early.isError, '아직 연결되지 않은 컴퓨터');
      const link = await TestHub.ready(api, as, { name: `카드 없는 컴퓨터 ${n}` });
      assert.deepEqual(await appCards(as), []);
      assert.ok((await call(as, 'todo_start', { card_id: id, version })).isError);
      const act = { card_id: id, version, action: 'drop' };
      assert.ok((await call(as, 'todo_act', act)).isError);
      link.close();
    }
    assert.equal((await one(chatId)).stage, 'ready');
  });
});
