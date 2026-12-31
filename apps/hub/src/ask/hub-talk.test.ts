import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PushCaller, PushReply } from '@moida/transcript';
import { HubTalk, type TalkView } from './hub-talk';

// 허브 앱에서 바로 시키기 (T7): 가짜 서버(ask_agent · agent_updates 흉내)로 보내기 · 소식 따라가기 · 질문 · 끝 · 오류.
// 서버 쪽(허브 기기의 권한 · 대화의 대상 컴퓨터)은 서버 시험 testing/hub-ask.api.test.ts가 본다

type Args = Record<string, unknown>;

/** 부른 도구를 적고, 차례로 준비한 답을 준다 */
class FakeServer implements PushCaller {
  readonly calls: { tool: string; args: Args }[] = [];
  readonly updates: (PushReply | Promise<PushReply> | Error)[] = [];
  ask: PushReply | Error = { value: { id: 'chat-1' } };

  async call(tool: string, args: Args): Promise<PushReply> {
    this.calls.push({ tool, args });
    const next = tool === 'ask_agent' ? this.ask : (this.updates.shift() ?? done('chat-1'));
    if (next instanceof Error) throw next;
    return next;
  }
}

const news = (n: number, kind: string, text: string) => ({
  n,
  chat_id: 'chat-1',
  kind,
  text,
  created_at: '2026-12-18T10:00:00.000Z',
});
const said = (n: number, text: string, hear: 'now' | 'start' | null) => ({
  ...news(n, 'appended', text),
  say: hear && { hear, says: [] },
});
const heard = (n: number, hear: 'read' | 'left', says: number[]) => ({
  ...news(n, 'heard', '읽었어요'),
  say: { hear, says },
});
const updates = (state: string, items: object[], cursor = items.length) => ({
  value: { news: items, cursor, board: [{ chat_id: 'chat-1', state }] },
});
const done = (_chat: string) => updates('done', []);

function talkWith(server: FakeServer, loggedIn = true) {
  const seen: TalkView[] = [];
  const talk = new HubTalk(
    server,
    () => loggedIn,
    (v) => seen.push(v),
    async () => {},
  );
  return { talk, seen, last: () => seen.at(-1) as TalkView };
}

/** 따라가기 고리가 끝날 때까지 */
async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
}

test('보내면 새 대화를 열고, 소식을 커서로 이어 받아 끝에서 멈춘다', async () => {
  const server = new FakeServer();
  server.updates.push(
    updates('working', [news(1, 'progress', '폴더를 읽는 중'), news(2, 'routed', '맡음')]),
    updates('done', [news(3, 'final', 'PDF 12개를 날짜별로 옮겼어요')], 3),
  );
  const { talk, last } = talkWith(server);
  await talk.send('  다운로드 폴더 정리해줘  ');
  await settle();

  const ask = server.calls[0];
  assert.equal(ask?.tool, 'ask_agent');
  assert.equal(ask?.args.message, '다운로드 폴더 정리해줘');
  assert.equal(ask?.args.chat_id, undefined, '새 대화');
  const follows = server.calls.filter((c) => c.tool === 'agent_updates');
  assert.equal(follows.length, 2, '끝나면 더 묻지 않는다');
  assert.equal(follows[0]?.args.after, undefined);
  assert.equal(follows[1]?.args.after, 2, '두 번째는 받은 커서 뒤부터');
  assert.equal(follows[0]?.args.wait_seconds, 25);

  const view = last();
  assert.equal(view.chatId, 'chat-1');
  assert.equal(view.state, 'done');
  assert.deepEqual(
    view.lines.map((l) => [l.kind, l.text]),
    [
      ['me', '다운로드 폴더 정리해줘'],
      ['progress', '폴더를 읽는 중'],
      ['final', 'PDF 12개를 날짜별로 옮겼어요'],
    ],
    '화면에 쓰지 않는 종류(routed)는 싣지 않는다',
  );
});

test('Moda가 물으면 question, 답은 같은 대화로 이어 보낸다. 승인을 기다리면 approval', async () => {
  const server = new FakeServer();
  server.updates.push(updates('working', [news(1, 'question', '하위 폴더도 옮길까요?')]));
  server.updates.push(updates('waiting_approval', [], 1));
  server.updates.push(updates('done', [news(2, 'final', '옮겼어요')], 2));
  const { talk, last, seen } = talkWith(server);
  await talk.send('정리해줘');
  await settle();
  assert.ok(seen.some((v) => v.state === 'question'));
  assert.ok(seen.some((v) => v.state === 'approval'));
  assert.equal(last().state, 'done');

  server.updates.push(updates('done', [news(3, 'final', '하위 폴더도 옮겼어요')], 3));
  await talk.send('응 하위도');
  await settle();
  const asks = server.calls.filter((c) => c.tool === 'ask_agent');
  assert.equal(asks[1]?.args.chat_id, 'chat-1', '같은 대화에 이어서');
  assert.equal(last().lines.at(-1)?.text, '하위 폴더도 옮겼어요');
});

test('오류: 로그인 전 · 너무 긴 말은 보내지 않고, 거절은 까닭과 함께, 끊기면 offline 뒤 다시 따라간다', async () => {
  const server = new FakeServer();
  const out = talkWith(server, false);
  await out.talk.send('정리해줘');
  assert.equal(out.last().error, 'no_login');
  assert.equal(server.calls.length, 0);

  const { talk, last } = talkWith(server);
  await talk.send('가'.repeat(HubTalk.TEXT_MAX + 1));
  assert.equal(last().error, 'too_long');
  assert.equal(server.calls.length, 0);

  server.ask = { refused: { code: 'forbidden', message: 'delegate 권한이 없어요' } };
  await talk.send('정리해줘');
  assert.deepEqual(
    [last().error, last().message, last().state],
    ['refused', 'delegate 권한이 없어요', 'idle'],
  );

  server.ask = { value: { id: 'chat-1' } };
  server.updates.push(new Error('끊김'), updates('done', [news(1, 'final', '끝')]));
  const seen: TalkView[] = [];
  const again = new HubTalk(
    server,
    () => true,
    (v) => seen.push(v),
    async () => {},
  );
  await again.send('정리해줘');
  await settle();
  assert.ok(seen.some((v) => v.error === 'offline'));
  assert.deepEqual([seen.at(-1)?.state, seen.at(-1)?.error], ['done', null]);
});

test('새 대화로 시작하면 비우고, 다음 말은 chat_id 없이 보낸다', async () => {
  const server = new FakeServer();
  const { talk, last } = talkWith(server);
  await talk.send('하나');
  await settle();
  talk.reset();
  assert.deepEqual([last().chatId, last().state, last().lines.length], [null, 'idle', 0]);
  await talk.send('둘');
  const asks = server.calls.filter((c) => c.tool === 'ask_agent');
  assert.equal(asks[1]?.args.chat_id, undefined);
});

test('바꾸기(H4h): 대화가 있을 때만 redirect를 싣는다', async () => {
  const server = new FakeServer();
  const { talk } = talkWith(server);
  await talk.send('처음 말', true);
  await settle();
  await talk.send('표만 먼저', true);
  await settle();
  const asks = server.calls.filter((c) => c.tool === 'ask_agent');
  assert.equal(asks[0]?.args.redirect, undefined, '새 대화에는 바꿀 차례가 없다');
  assert.equal(asks[1]?.args.redirect, true);
  assert.equal(asks[1]?.args.chat_id, 'chat-1');
});

test('이 컴퓨터의 Moda가 쓰는 중인 글을 바로 보이고, 답이 오면 걷는다. 다른 대화의 줄은 보지 않는다', async () => {
  const server = new FakeServer();
  let finish: (reply: PushReply) => void = () => {};
  const { talk, last } = talkWith(server);
  const call = server.call.bind(server);
  server.call = (tool, args) =>
    tool === 'agent_updates' ? new Promise((done) => (finish = done)) : call(tool, args);
  await talk.send('표 만들어줘');
  const line = (more: object) =>
    ({
      taskId: 't',
      chatId: 'chat-1',
      title: '',
      doing: '',
      thought: '',
      text: '',
      ...more,
    }) as never;
  talk.heard(line({ state: 'work', chatId: 'chat-2', text: '남의 글' }));
  assert.equal(last().live, null);
  talk.heard(line({ state: 'work', doing: '쓰는 중', text: '세 곳 중' }));
  assert.deepEqual(last().live, { doing: '쓰는 중', text: '세 곳 중' });
  talk.heard(line({ state: 'done', doing: '세 곳 중' }));
  assert.deepEqual(last().live, { doing: '', text: '세 곳 중' }, '답이 올 때까지 둔다');
  finish(updates('done', [news(1, 'final', '세 곳 중 B가 싸요')]));
  await settle();
  assert.equal(last().live, null);
  assert.equal(last().lines.at(-1)?.text, '세 곳 중 B가 싸요');
});

test('끝나면 걸린 시간을 나눠 한 줄로. 새로 시키면 다시 잰다', async () => {
  const server = new FakeServer();
  const { talk, last } = talkWith(server);
  let finish: (reply: PushReply) => void = () => {};
  const call = server.call.bind(server);
  server.call = (tool, args) =>
    tool === 'agent_updates' ? new Promise((done) => (finish = done)) : call(tool, args);
  await talk.send('민준이한테 안녕 보내줘');
  const line = (state: string, spent: object) =>
    ({
      taskId: 't',
      chatId: 'chat-1',
      title: '',
      doing: '',
      thought: '',
      text: '',
      state,
      spent,
    }) as never;
  talk.heard(line('ready', { ready: 2100, screen: 4000 }));
  assert.equal(last().spent, null, '끝나기 전에는 보이지 않는다');
  talk.heard(line('done', { moda: 61_000, hands: 300 }));
  finish(updates('done', [news(1, 'final', '보냈어요')]));
  await settle();
  assert.equal(last().spent, '1분 7초 · 준비 2초 · Moda 생각 1분 1초 · 화면 생각 4초');
  await talk.send('고마워');
  finish(updates('done', [news(2, 'final', '네')]));
  await settle();
  assert.equal(last().spent, null, '잰 것이 없으면 비운다');
});

test('지난 대화를 열면 한 말과 소식을 때의 차례로 보이고, 끝나지 않았으면 이어 따라간다 (5d-2)', async () => {
  const server = new FakeServer();
  const at = (n: number) => `2026-12-29T10:0${n}:00.000Z`;
  const first = updates('working', [
    { ...news(1, 'final', '로그인을 고쳤어요'), created_at: at(1) },
    { ...news(2, 'appended', '테스트도'), created_at: at(3) },
    { ...news(3, 'progress', '테스트를 쓰는 중'), created_at: at(4) },
  ]);
  const said = [
    { text: '로그인 고쳐줘', at: at(0) },
    { text: '이어서', at: at(2) },
  ];
  server.updates.push({ value: { ...first.value, said } });
  server.updates.push(updates('done', [news(4, 'final', '다 했어요')], 4));
  const { talk, last } = talkWith(server);
  await talk.load('chat-1');
  await settle();
  assert.deepEqual(
    last().lines.map((l) => [l.kind, l.text]),
    [
      ['me', '로그인 고쳐줘'],
      ['final', '로그인을 고쳤어요'],
      ['me', '이어서'],
      ['me', '테스트도'],
      ['progress', '테스트를 쓰는 중'],
      ['final', '다 했어요'],
    ],
  );
  assert.equal(server.calls[0]?.args.after, undefined);
  assert.equal(server.calls[1]?.args.after, 3);
});

const says = (view: TalkView) =>
  view.lines.filter((l) => l.kind === 'me').map((l) => [l.text, l.say]);

/** 소식 하나를 붙들어 둔다: 말을 보낸 뒤에 놓는다 */
function held() {
  let release: (reply: PushReply) => void = () => {};
  const reply = new Promise<PushReply>((done) => {
    release = done;
  });
  return { reply, release };
}

test('이어서 말하기: 보낸 말에 상태가 붙고, 읽으면 바뀐다. 웹에서 보낸 말도 보인다', async () => {
  const server = new FakeServer();
  const { talk, last, seen } = talkWith(server);
  const opened = held();
  server.updates.push(opened.reply);
  server.updates.push(updates('working', [heard(3, 'read', [1])], 3));
  server.updates.push(updates('done', [news(4, 'final', '했어요')], 4));
  await talk.send('고쳐줘');
  await talk.send(' 이유도 남겨줘 ');
  opened.release(updates('working', [said(1, '이유도 남겨줘', 'now'), said(2, '웹에서', 'start')]));
  await settle();
  const first = seen.find((v) => v.lines.some((l) => l.say === 'now'));
  assert.deepEqual(first && says(first), [
    ['고쳐줘', undefined],
    ['이유도 남겨줘', 'now'],
    ['웹에서', 'start'],
  ]);
  assert.ok(seen.some((v) => says(v).some(([, s]) => s === 'read') && v.state === 'working'));
  assert.deepEqual(says(last()), [
    ['고쳐줘', undefined],
    ['이유도 남겨줘', 'read'],
    ['웹에서', 'read'],
  ]);
  assert.equal(last().state, 'done');
});

test('읽기 전에 끝난 말: 회차가 끝나도 그 답이 올 때까지 이어 받는다', async () => {
  const server = new FakeServer();
  const { talk, last, seen } = talkWith(server);
  const first = held();
  server.updates.push(first.reply);
  server.updates.push(updates('done', [heard(2, 'left', [1]), news(3, 'final', '했어요')], 3));
  server.updates.push(updates('done', [news(4, 'reply', '더한 것도 했어요')], 4));
  await talk.send('고쳐줘');
  await talk.send('하나 더');
  first.release(updates('working', [said(1, '하나 더', 'now')]));
  await settle();
  assert.ok(seen.some((v) => v.state === 'working' && v.lines.at(-1)?.text === '했어요'));
  assert.deepEqual(says(last())[1], ['하나 더', 'apart']);
  assert.equal(last().lines.at(-1)?.text, '더한 것도 했어요');
  assert.equal(last().state, 'done');
});

test('따로 하는 답이 끝내 오지 않으면 그만 기다린다. 옛 서버의 소식에는 상태를 붙이지 않는다', async () => {
  const server = new FakeServer();
  const { talk, last } = talkWith(server);
  server.updates.push(updates('done', [said(1, '하나 더', 'now'), heard(2, 'left', [1])], 2));
  await talk.send('하나 더');
  for (let i = 0; i < 5; i++) await settle();
  assert.equal(last().state, 'done');

  const old = new FakeServer();
  const again = talkWith(old);
  old.updates.push(updates('done', [news(1, 'appended', '덧'), news(2, 'final', '끝')]));
  await again.talk.send('덧');
  await settle();
  assert.deepEqual(says(again.last()), [['덧', undefined]]);
});

test('멈추고 바꾸기: 바꾼 말에 상태가 붙고 기다리던 말은 새 회차로 넘어간다. 지난 대화도 같은 상태로', async () => {
  const server = new FakeServer();
  const { talk, seen, last } = talkWith(server);
  server.updates.push(new Error('끊김'));
  server.updates.push(updates('working', [said(1, '하나 더', 'now')]));
  await talk.send('고쳐줘');
  await talk.send('하나 더');
  await talk.send('100원으로', true);
  assert.ok(seen.some((v) => says(v).some(([text, s]) => text === '100원으로' && s === 'swap')));
  await settle();

  const past = [said(1, '하나 더', 'now'), heard(2, 'read', [1]), said(3, '또', 'now')];
  const reply = updates('working', past, 3);
  server.updates.push({
    value: { ...reply.value, said: [{ text: '고쳐줘', at: '2026-12-18T09:00:00.000Z' }] },
  });
  await talk.load('chat-1');
  const loaded = seen.find((v) => v.lines.some((l) => l.text === '또'));
  assert.deepEqual(loaded && says(loaded), [
    ['고쳐줘', undefined],
    ['하나 더', 'read'],
    ['또', 'now'],
  ]);
  talk.close();
  assert.ok(last());
});

test('사진과 모델을 함께 보내고, 사진만이면 서버와 같은 말로 보인다', async () => {
  const server = new FakeServer();
  const { talk, last } = talkWith(server);
  await talk.send('', false, undefined, {
    photos: ['p1', 'p2'],
    tune: { model: 'opus', effort: 'high' },
  });
  const { images, model, effort, message } = server.calls[0]?.args ?? {};
  assert.deepEqual([images, model, effort], [[{ id: 'p1' }, { id: 'p2' }], 'opus', 'high']);
  assert.equal(message, '사진을 보냈어요');
  await settle();
  const [mine] = last().lines;
  assert.deepEqual([mine?.photos, mine?.shots], [2, ['p1', 'p2']]);
  // 고르지 않으면 싣지 않는다: 그 대화의 모델이 그대로다
  await talk.send('이어서');
  const next = server.calls.filter((c) => c.tool === 'ask_agent')[1]?.args ?? {};
  assert.deepEqual(['images' in next, 'model' in next, 'effort' in next], [false, false, false]);
});

test('다시 연 대화와 다른 화면에서 보낸 말에도 사진 수가 남는다', async () => {
  const server = new FakeServer();
  const at = '2026-12-18T09:00:00.000Z';
  const news = { ...said(1, '이것도', 'now'), photos: 1 };
  const { value } = updates('done', [news]);
  server.updates.push({ value: { ...value, said: [{ text: '봐줘', at, photos: 2 }] } });
  const { talk, last } = talkWith(server);
  await talk.load('chat-1');
  assert.deepEqual(
    last().lines.map((l) => [l.text, l.photos]),
    [
      ['봐줘', 2],
      ['이것도', 1],
    ],
  );
});
