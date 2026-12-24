import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Change, FlightPace } from './flight-pace';
import type { PilotAct } from './pilot-answer';

// 막힌 것을 세는 규칙 (docs/허브.md 5m장)

const click = (x: number): PilotAct => ({ kind: 'click', x, y: 1, on: '' });
const wait = (ms: number): PilotAct => ({ kind: 'wait', ms });
const type: PilotAct = { kind: 'type', text: '6' };

function step(
  pace: FlightPace,
  act: PilotAct,
  change: Change,
  over: { failed?: string; closer?: boolean } = {},
): string {
  return pace.step({
    acts: [act],
    change,
    failed: over.failed ?? null,
    closer: over.closer ?? false,
  });
}

test('첫 모델은 두 번, 마지막 모델은 네 번 나아가지 못하면 막힌 것', () => {
  for (const [final, max] of [
    [false, 2],
    [true, 4],
  ] as const) {
    const pace = new FlightPace(final);
    for (let i = 1; i < max; i++) {
      step(pace, click(i), 'none');
      assert.equal(pace.stuck, null);
    }
    step(pace, click(max), 'none');
    assert.match(String(pace.stuck), /나아가지 않아요/);
  }
});

test('못 한 까닭은 화면이 바뀌었어도 세고, 그대로 돌려준다', () => {
  const pace = new FlightPace(false);
  step(pace, click(1), 'moved', { failed: '권한 밖' });
  assert.equal(pace.slipped, true);
  step(pace, click(2), 'moved', { failed: '권한 밖' });
  assert.equal(pace.stuck, '권한 밖');
});

test('나아가면 다시 센다', () => {
  const pace = new FlightPace(false);
  step(pace, click(1), 'none');
  step(pace, click(2), 'moved');
  step(pace, click(3), 'none');
  assert.equal(pace.stuck, null);
});

test('로딩을 기다리는 것은 막힌 것이 아니지만, 25초 넘게 그대로면 막힌 것', () => {
  const pace = new FlightPace(false);
  for (let i = 0; i < 4; i++) step(pace, wait(5000), i % 2 ? 'none' : 'slight');
  assert.deepEqual([pace.stuck, pace.slipped], [null, false]);
  step(pace, wait(5000), 'none');
  assert.match(String(pace.stuck), /기다려도/);
});

test('0초로 기다리기를 되풀이해도 끝이 있다', () => {
  const pace = new FlightPace(false);
  let n = 0;
  while (pace.stuck === null && n < 100) {
    step(pace, wait(0), 'none');
    n += 1;
  }
  assert.equal(n, 50);
});

test('화면이 바뀌는 동안 같은 명령은 이어 하되, 네 번째부터 알리고 열두 번이면 막힌 것', () => {
  const pace = new FlightPace(false);
  const said = Array.from({ length: 11 }, () => step(pace, click(1), 'moved'));
  assert.equal(pace.stuck, null);
  assert.deepEqual(said.slice(0, 3), ['', '', '']);
  assert.match(String(said[3]), /4번째/);
  step(pace, click(1), 'moved');
  assert.match(String(pace.stuck), /되풀이/);
});

test('작은 변화는 글을 쓴 것이면 나아간 것이고, 똑같은 화면과 다르게 말한다', () => {
  const pace = new FlightPace(false);
  assert.match(step(pace, type, 'slight'), /작은 변화/);
  assert.equal(pace.slipped, false);
  assert.match(step(pace, type, 'none'), /그대로/);
  assert.equal(pace.slipped, true);
  assert.match(step(pace, click(1), 'slight'), /작은 변화/);
  assert.equal(pace.slipped, true);
});

test('크게 볼 사진을 받은 것은 나아간 것', () => {
  const pace = new FlightPace(false);
  step(pace, click(1), 'none');
  assert.equal(step(pace, click(2), 'none', { closer: true }), '');
  assert.equal(pace.slipped, false);
});

test('막힌 까닭의 값: 못 누른 것 · 기다린 것 · 되풀이한 것 (D1c-1)', () => {
  const missed = new FlightPace(false);
  for (let i = 0; i < 2; i++)
    missed.step({
      acts: [click(i)],
      failed: '없어요',
      code: 'not_found',
      change: 'none',
      closer: false,
    });
  assert.equal(missed.why, 'not_found');
  const slow = new FlightPace(false);
  while (slow.stuck === null) step(slow, wait(10_000), 'none');
  assert.equal(slow.why, 'loading');
  const again = new FlightPace(false);
  while (again.stuck === null) step(again, click(1), 'moved');
  assert.equal(again.why, 'loop');
});
