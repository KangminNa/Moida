import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HubLinks } from '../link/hub-links';
import { HubL2Board } from './hub-l2-board';

// 서버의 빠른 모델 (T2): 러너가 물으러 오지 않으면 no_server, 꺼낸 물음의 답은 그 허브에 re로 간다

class SentLinks extends HubLinks {
  readonly sent: { hubId: string; type: string; data: Record<string, unknown> }[] = [];
  override send(hubId: string, type: string, data: Readonly<Record<string, unknown>>): boolean {
    this.sent.push({ hubId, type, data: { ...data } });
    return true;
  }
}

const HUB = 'hub-1';

test('서버 러너가 없으면 바로 no_server로 답한다', () => {
  const links = new SentLinks();
  const board = new HubL2Board(links);
  board.put(HUB, 're-1', '{"goal":"x"}', 1_000_000);
  assert.deepEqual(links.sent, [
    { hubId: HUB, type: 'l2.answer', data: { re: 're-1', error: 'no_server' } },
  ]);
});

test('러너가 꺼내 답하면 그 허브에 re로 넘긴다 · 두 번 답하면 false', async () => {
  const links = new SentLinks();
  const board = new HubL2Board(links);
  await board.take(3, 0, Date.now());
  board.put(HUB, 're-2', '{"goal":"y"}', Date.now());
  const asks = await board.take(3, 0, Date.now());
  assert.equal(asks.length, 1);
  assert.equal(asks[0]?.ask, '{"goal":"y"}');
  assert.equal(await board.take(3, 0, Date.now()).then((a) => a.length), 0);
  assert.equal(board.answer(asks[0]?.id ?? '', { text: '{"steps":[]}' }), true);
  assert.deepEqual(links.sent.at(-1), {
    hubId: HUB,
    type: 'l2.answer',
    data: { re: 're-2', text: '{"steps":[]}' },
  });
  assert.equal(board.answer(asks[0]?.id ?? '', { text: 'again' }), false);
});

test('기다리던 러너는 물음이 오면 깨어난다 · 허브마다 4개까지', async () => {
  const links = new SentLinks();
  const board = new HubL2Board(links);
  await board.take(1, 0, Date.now());
  const waiting = board.take(8, 5_000, Date.now());
  for (let i = 0; i < 5; i += 1) board.put(HUB, `re-${i}`, '{}', Date.now());
  assert.equal((await waiting).length, 4);
  assert.deepEqual(links.sent.at(-1)?.data, { re: 're-4', error: 'busy' });
});
