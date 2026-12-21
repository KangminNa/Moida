import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type PairCount, PlanLearn } from './plan-learn';
import { type PackPick, PlanPack } from './plan-pack';

const zero = { placed: 0, read: 0 };

test('배운 몫: 표본이 모자라면 기본, 많이 읽힌 칸은 몫이 늘고 합은 1', () => {
  const few = PlanLearn.shares({
    now: { placed: 10, read: 0 },
    decided: zero,
    similar: zero,
    ref: zero,
  });
  assert.equal(few.learned, false);
  assert.deepEqual(few.shares, PlanPack.SHARE);

  const got = PlanLearn.shares({
    now: { placed: 20, read: 1 },
    decided: { placed: 10, read: 1 },
    similar: { placed: 10, read: 1 },
    ref: { placed: 10, read: 8 },
  });
  assert.equal(got.learned, true);
  assert.ok(got.shares.ref > PlanPack.SHARE.ref);
  assert.ok(got.shares.now < PlanPack.SHARE.now);
  const sum = Object.values(got.shares).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum - 1) < 0.01);
  // 0.5~2배로 묶는다 (합을 맞추기 전): ref는 기본의 2배를 크게 넘지 않는다
  assert.ok(got.shares.ref <= PlanPack.SHARE.ref * 2 * 1.5);
});

test('배운 몫으로 묶으면 칸 차례는 그대로, 방만 바뀐다', () => {
  const pick = (n: number, over: Partial<PackPick>): PackPick => ({
    sessionId: `s${n}`,
    title: `세션 ${n}`,
    n,
    from: n,
    to: n,
    at: null,
    state: 'moved',
    ask: '물음 '.repeat(40),
    decision: '결론 '.repeat(40),
    why: ['낱말'],
    via: 'direct',
    edge: null,
    staleBy: null,
    excerpt: null,
    ...over,
  });
  const picks = Array.from({ length: 10 }, (_, i) => pick(i + 1, {}));
  const base = PlanPack.pack(picks, 1200);
  const more = PlanPack.pack(picks, 1200, { now: 0.1, decided: 0.1, similar: 0.1, ref: 0.7 });
  assert.ok(more.placed.length >= base.placed.length);
  assert.ok(more.text.startsWith('## 참고'));
});

const pair = (over: Partial<PairCount>): PairCount => ({
  word: '결제',
  target: 'file:src/pay.ts',
  both: 3,
  sessions: 2,
  word_turns: 4,
  target_turns: 5,
  read: 0,
  ...over,
});

test('사전: 함께 나온 회차 · 세션 · lift의 아래를 넘는 짝만, 낱말마다 3 · 모두 5', () => {
  assert.equal(PlanLearn.lift(pair({}), 100), 15);
  const got = PlanLearn.lexicon(
    [
      pair({}),
      pair({ target: 'file:a.ts', both: 2 }), // 함께 나온 회차가 적다
      pair({ target: 'file:b.ts', sessions: 1 }), // 한 세션뿐
      pair({ target: 'repo:moida', target_turns: 90 }), // 흔한 대상: lift 낮음
      pair({ target: 'file:c.ts', both: 4 }),
      pair({ target: 'file:d.ts', both: 3, read: 2 }),
      pair({ target: 'file:e.ts' }),
      pair({ word: '로그', target: 'file:log.ts' }),
      pair({ word: '로그', target: 'file:src/pay.ts' }),
    ],
    100,
  );
  assert.deepEqual(
    got.map((l) => `${l.word} ${l.target}`),
    [
      '결제 file:d.ts',
      '결제 file:c.ts',
      '결제 file:e.ts',
      '로그 file:log.ts',
      '로그 file:src/pay.ts',
    ],
  );
  assert.equal(PlanLearn.why(got[0] as never), '사전: 결제 → file:d.ts');
  assert.deepEqual(PlanLearn.lexicon([], 0), []);
});

test('사람이 뺀 것 (C4a): 칸의 비율이 내려가고, 많이 뺀 짝은 사전에서 빠진다', () => {
  assert.ok(
    PlanLearn.rate({ placed: 10, read: 5, dropped: 4 }) < PlanLearn.rate({ placed: 10, read: 5 }),
  );
  const got = PlanLearn.lexicon(
    [pair({ both: 4, dropped: 3 }), pair({ target: 'file:ok.ts', both: 4, dropped: 2 })],
    100,
  );
  assert.deepEqual(
    got.map((l) => l.target),
    ['file:ok.ts'],
  );
});
