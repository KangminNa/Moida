import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type ScreenBody, ScreenQueue } from './screen-queue.ts';

// 서버 브라우저에 보낼 동작의 줄 (2026-11-29 반응 속도): 차례는 지키고, 앞의 것을 보내는 동안 쌓인
// 움직임 · 올리기는 마지막 자리만, 글자는 이어 붙이고, 스크롤은 더한다. 클릭 · 키는 합치지 않는다

/** 보낼 때마다 sent에 적고, release를 부를 때까지 붙잡는 가짜 서버 */
function slowServer() {
  const sent: ScreenBody[] = [];
  let release: () => void = () => undefined;
  const post = (body: ScreenBody) =>
    new Promise<void>((done) => {
      sent.push(body);
      release = done;
    });
  return { sent, post, next: () => release() };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

test('보내는 동안 쌓인 움직임은 마지막 자리 하나, 글자는 하나로 이어 붙인다', async () => {
  const server = slowServer();
  const queue = new ScreenQueue(server.post);
  queue.send({ type: 'press', x: 1, y: 1 });
  for (let x = 2; x <= 20; x++) queue.send({ type: 'move', x, y: 1 });
  queue.send({ type: 'release', x: 20, y: 1 });
  queue.send({ type: 'text', text: '안녕' });
  queue.send({ type: 'text', text: '하세요' });
  queue.send({ type: 'key', key: 'Enter', mods: 0 });
  for (let i = 0; i < 6; i++) {
    await tick();
    server.next();
  }
  await tick();
  assert.deepEqual(server.sent, [
    { type: 'press', x: 1, y: 1 },
    { type: 'move', x: 20, y: 1 },
    { type: 'release', x: 20, y: 1 },
    { type: 'text', text: '안녕하세요' },
    { type: 'key', key: 'Enter', mods: 0 },
  ]);
});

test('클릭은 합치지 않고, 스크롤은 더하고, 글자는 2,000자를 넘기면 나눈다', async () => {
  const server = slowServer();
  const queue = new ScreenQueue(server.post);
  queue.send({ type: 'click', x: 1, y: 1, count: 1 });
  queue.send({ type: 'click', x: 1, y: 1, count: 2 });
  queue.send({ type: 'scroll', x: 5, y: 5, dy: 400 });
  queue.send({ type: 'scroll', x: 5, y: 5, dy: 400 });
  queue.send({ type: 'text', text: 'a'.repeat(1_500) });
  queue.send({ type: 'text', text: 'b'.repeat(600) });
  for (let i = 0; i < 6; i++) {
    await tick();
    server.next();
  }
  await tick();
  assert.deepEqual(
    server.sent.map((b) => [b.type, b.count ?? b.dy ?? String(b.text ?? '').length]),
    [
      ['click', 1],
      ['click', 2],
      ['scroll', 800],
      ['text', 1_500],
      ['text', 600],
    ],
  );
});

test('뒤에 할 일(after)은 앞의 동작이 다 간 뒤에, 하나가 실패해도 다음 것은 간다', async () => {
  const order: string[] = [];
  const queue = new ScreenQueue(async (body) => {
    order.push(String(body.type));
    if (body.type === 'back') throw new Error('닫힌 탭이에요');
  });
  queue.send({ type: 'back' });
  queue.after(async () => {
    order.push('옮기기');
  });
  queue.send({ type: 'reload' });
  for (let i = 0; i < 5; i++) await tick();
  assert.deepEqual(order, ['back', '옮기기', 'reload']);
});
