import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DeskWindowFull } from '../desktop/desk-overview';
import type { ChatLine, ChatPage } from './chat-lines';
import { ReplyWatch } from './reply-watch';
import type { SendResult } from './watch-plan';

// 지켜보기의 흐름 (V5b): 시계와 창을 손으로 움직인다

const them = (text: string): ChatLine => ({ who: 'them', text });
const me = (text: string): ChatLine => ({ who: 'me', text });
const TASK = '0193e000-0000-7000-8000-0000000000d1';

/** 지금 기다리는 답의 id */
const draftOf = (watch: ReplyWatch): string => watch.draft?.id ?? '';

function setup(first: ChatLine[] = [them('안녕하세요'), me('네 안녕하세요')], max = 10) {
  const w = {
    now: 1_000_000,
    page: { with: '김민준', lines: first, typing: false, group: false } as ChatPage | null,
    gray: 0,
    minimized: false,
    gone: false,
    site: 'chat.example.com',
    allowed: 'ok' as 'ok' | 'paused' | 'no_grant',
    reads: 0,
    sent: [] as string[],
    result: { state: 'seen' } as SendResult,
    states: [] as string[],
  };
  const window = { window: 'w1', app: 'Chrome', title: '메신저' };
  const watch = new ReplyWatch(
    {
      id: 'x',
      app: 'Chrome',
      partner: '김민준',
      window: 'w1',
      site: 'chat.example.com',
      max,
      until: w.now + 3_600_000,
    },
    TASK,
    w.page as ChatPage,
    {
      now: () => w.now,
      windows: async () =>
        w.gone ? [] : [{ ...window, minimized: w.minimized } as unknown as DeskWindowFull],
      thumb: async () => new Uint8Array(5760).fill(w.gray),
      site: async () => w.site,
      read: async () => {
        w.reads += 1;
        return w.page;
      },
      allowed: () => w.allowed,
      send: async (_watch, text) => {
        w.sent.push(text);
        return w.result;
      },
      changed: (x) => w.states.push(x.reason ? `${x.state}:${x.reason}` : x.state),
    },
  );
  /** seconds 동안 3초마다 본다 */
  const pass = async (seconds: number) => {
    for (let s = 0; s < seconds; s += 3) {
      w.now += 3000;
      await watch.tick();
    }
  };
  const say = (...lines: ChatLine[]) => {
    w.page = { ...(w.page as ChatPage), lines: [...(w.page?.lines ?? []), ...lines] };
    w.gray += 40;
  };
  return { w, watch, pass, say };
}

test('바뀌지 않은 창은 다시 읽지 않고, 새 말이 끝나고 20초가 조용하면 한 번만 깨운다', async () => {
  const { w, watch, pass, say } = setup();
  await pass(60);
  assert.equal(w.reads, 1);
  assert.equal(watch.state, 'watching');
  say(them('자료 언제 돼요?'));
  await pass(12);
  assert.equal(watch.state, 'watching', '아직 더 쓸 수 있다');
  say(them('내일까지 필요해요'));
  await pass(60);
  assert.equal(watch.state, 'heard');
  assert.equal(watch.n, 1);
  assert.equal(w.reads, 3);
  assert.deepEqual(
    watch.tell().fresh.map((l) => l.text),
    ['자료 언제 돼요?', '내일까지 필요해요'],
  );
});

test('입력 중이면 기다린다. 내가 직접 답하면 깨우지 않는다', async () => {
  const { w, watch, pass, say } = setup();
  await pass(9);
  say(them('음'));
  w.page = { ...(w.page as ChatPage), typing: true };
  await pass(60);
  assert.equal(watch.state, 'watching');
  w.page = { ...(w.page as ChatPage), typing: false };
  say(me('네 말씀하세요'));
  await pass(60);
  assert.equal(watch.state, 'watching');
  assert.equal(watch.n, 0);
});

test('쓴 답은 사람이 눌러야 나간다. 고친 글이 나가고, 보내기 직전에 한 번 더 읽는다', async () => {
  const { w, watch, pass, say } = setup();
  assert.equal(watch.propose('먼저'), 'answered', '마지막 말이 내 것이면 받지 않는다');
  await pass(9);
  say(them('자료 언제 돼요?'));
  await pass(45);
  watch.tell();
  assert.equal(watch.propose('내일 드릴게요'), null);
  assert.equal(watch.state, 'drafted');
  await pass(60);
  assert.deepEqual(w.sent, [], '누르기 전에는 나가지 않는다');
  await watch.release('다른 id', '내일 드릴게요');
  assert.deepEqual(w.sent, []);
  await watch.release(watch.draft?.id ?? '', '내일 오전에 드릴게요');
  assert.deepEqual(w.sent, ['내일 오전에 드릴게요']);
  assert.equal(watch.replies, 1);
  assert.equal(watch.state, 'watching');
  // 보낸 내 말이 화면에 떠도 새 말로 보지 않는다
  say(me('내일 오전에 드릴게요'));
  await pass(60);
  assert.equal(watch.n, 1);
});

test('기다리는 사이 새 말이 오면 답을 버리고 다시 깨운다. 누른 순간에 온 말도 막는다', async () => {
  const { w, watch, pass, say } = setup();
  await pass(9);
  say(them('자료 언제 돼요?'));
  await pass(45);
  assert.equal(watch.propose('내일요'), 'new_message', '읽지 않은 말이 있으면 받지 않는다');
  watch.tell();
  assert.equal(watch.propose('내일요'), null);
  say(them('아 됐어요'));
  await pass(12);
  assert.equal(watch.draft, null);
  await pass(45);
  assert.equal(watch.n, 2);
  assert.equal(watch.tell().fresh.length, 2);
  watch.propose('네');
  const id = draftOf(watch);
  say(them('잠깐만요'));
  await watch.release(id, '네');
  assert.deepEqual(w.sent, []);
  assert.equal(watch.state, 'watching');
});

test('보내지 못하면 글을 남기고 까닭을 보인다. 나갔는지 모르면 끝낸다', async () => {
  const { w, watch, pass, say } = setup([them('안녕하세요')]);
  watch.tell();
  watch.propose('안녕하세요!');
  w.minimized = true;
  await watch.release(watch.draft?.id ?? '', '안녕하세요!');
  assert.match(watch.draft?.error ?? '', /최소화/);
  w.minimized = false;
  w.result = { state: 'failed', why: '보내기를 거절했어요' };
  await watch.release(watch.draft?.id ?? '', '안녕하세요!');
  assert.equal(watch.draft?.error, '보내기를 거절했어요');
  assert.equal(watch.draft?.text, '안녕하세요!');
  w.result = { state: 'unseen' };
  await watch.release(watch.draft?.id ?? '', '안녕하세요!');
  assert.equal(watch.state, 'stopped');
  assert.equal(watch.reason, 'unseen');
  say(them('?'));
  await pass(30);
  assert.equal(w.sent.length, 2, '끝난 뒤에는 보내지 않는다');
});

test('다른 창 · 다른 탭 · 다른 대화는 찍거나 읽은 것으로 치지 않고 쉰다. 돌아오면 이어 본다', async () => {
  const { w, watch, pass, say } = setup();
  await pass(9);
  const mine = w.page as ChatPage;
  w.site = 'bank.example.com';
  const { reads } = w;
  w.gray += 80;
  await pass(30);
  assert.equal(watch.reason, 'other_site');
  assert.equal(w.reads, reads, '다른 사이트는 읽지 않는다');
  w.site = 'chat.example.com';
  w.page = { ...mine, with: '이서연', lines: [them('비밀이에요')] };
  await pass(9);
  assert.equal(watch.reason, 'other_chat');
  assert.equal(JSON.stringify(watch.tell()).includes('비밀'), false);
  w.page = mine;
  say(them('돌아왔어요?'));
  await pass(45);
  assert.equal(watch.state, 'heard');
});

test('끝: 시간 · 답장 수 · 창 닫힘 · 권한. 기다리는 답은 시간이 지나도 남는다', async () => {
  const time = setup([them('안녕하세요')]);
  time.watch.tell();
  time.watch.propose('네');
  time.w.now += 7_200_000;
  await time.watch.tick();
  assert.equal(time.watch.state, 'drafted');
  time.watch.drop(time.watch.draft?.id ?? '');
  await time.watch.tick();
  assert.equal(time.watch.reason, 'time');

  const max = setup([them('안녕하세요')], 1);
  max.watch.tell();
  max.watch.propose('네');
  await max.watch.release(max.watch.draft?.id ?? '', '네');
  assert.equal(max.watch.reason, 'max');

  const gone = setup();
  gone.w.gone = true;
  await gone.watch.tick();
  assert.equal(gone.watch.reason, 'window_gone');

  const grant = setup();
  grant.w.allowed = 'no_grant';
  await grant.watch.tick();
  assert.equal(grant.watch.reason, 'no_grant');
});

test('깨운 회차가 답 없이 끝나면 다시 지켜본다. 지난 깨움의 소식은 넘긴다', async () => {
  const { watch, pass, say } = setup();
  await pass(9);
  say(them('넵 😀'));
  await pass(45);
  watch.turned(0, 'gone', null);
  assert.equal(watch.state, 'heard');
  const next = '0193e000-0000-7000-8000-0000000000d2';
  watch.turned(1, 'working', next);
  assert.equal(watch.taskId, next);
  watch.tell();
  watch.turned(1, 'done', next);
  assert.equal(watch.state, 'watching');
  await pass(60);
  assert.equal(watch.n, 1, '같은 말로 다시 깨우지 않는다');
});
