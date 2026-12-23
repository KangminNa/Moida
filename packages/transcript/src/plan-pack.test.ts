import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type PackPick, PlanPack } from './plan-pack';

const pick = (n: number, over: Partial<PackPick> = {}): PackPick => ({
  sessionId: `s${n}`,
  title: `세션 ${n}`,
  n,
  from: n * 10,
  to: n * 10 + 5,
  at: Date.UTC(2026, 11, 10),
  state: 'resolved',
  ask: `물음 ${n}`,
  decision: `결론 ${n}`,
  why: ['낱말 2'],
  via: 'direct',
  edge: null,
  staleBy: null,
  excerpt: null,
  ...over,
});

test('칸: 나중에 바뀜 → 참고, 안 끝남 · 나중에 고침 → 지금, 해결 + 결론 → 정한 것, 퍼짐 → 비슷한 것', () => {
  assert.equal(
    PlanPack.sectionOf(pick(1, { staleBy: { sessionId: 'x', n: 2 }, state: 'open' })),
    'ref',
  );
  assert.equal(PlanPack.sectionOf(pick(1, { state: 'unresolved' })), 'now');
  assert.equal(PlanPack.sectionOf(pick(1, { edge: 'later', via: 'spread' })), 'now');
  assert.equal(PlanPack.sectionOf(pick(1)), 'decided');
  assert.equal(PlanPack.sectionOf(pick(1, { decision: null, via: 'spread' })), 'similar');
  assert.equal(PlanPack.sectionOf(pick(1, { decision: null, state: 'moved' })), 'ref');
});

test('묶기: 칸 머리 차례, 예산 안, 1위는 원문 발췌, 나중에 바뀐 것은 카드 한 줄', () => {
  const excerpt = {
    ask: '환불 흐름 고쳐 줘 '.repeat(5),
    answer: '고쳤어요',
    files: ['src/pay.ts'],
  };
  const picks = [
    pick(1, { state: 'open', excerpt }),
    pick(2, { excerpt }),
    pick(3, { via: 'spread', decision: null, edge: 'ask' }),
    pick(4, { staleBy: { sessionId: 's9', n: 1 } }),
  ];
  const { text, placed } = PlanPack.pack(picks, 3000);
  assert.ok(text.length <= 3000);
  const heads = text.split('\n').filter((l) => l.startsWith('## '));
  assert.deepEqual(heads, ['## 지금 잇는 것', '## 정한 것', '## 비슷한 것', '## 참고']);
  assert.deepEqual(
    placed.map((p) => [p.index, p.section, p.level]),
    [
      [0, 'now', 'raw'],
      [1, 'decided', 'raw'],
      [2, 'similar', 'summary'],
      [3, 'ref', 'card'],
    ],
  );
  assert.match(text, /바꾼 파일: src\/pay\.ts/);
  assert.match(text, /나중에 바뀜 → session_id=s9 회차 1/);
});

test('예산: 작으면 요약 · 카드로 내려가고 넘지 않는다, 남은 몫은 아래 칸으로', () => {
  const long = '길게 '.repeat(80);
  const many = Array.from({ length: 20 }, (_, i) =>
    pick(i + 1, { state: 'moved', ask: long, decision: long }),
  );
  const small = PlanPack.pack(many, 900);
  assert.ok(small.text.length <= 900, String(small.text.length));
  assert.ok(
    small.placed.every((p) => p.section === 'ref'),
    '빈 위 칸의 몫이 참고로 넘어간다',
  );
  assert.deepEqual(
    small.placed.map((p) => p.level),
    ['summary', 'summary', 'card'],
  );
  assert.ok(PlanPack.pack(many, 5000).placed.length > small.placed.length);
  assert.deepEqual(PlanPack.pack([], 3000), { text: '', placed: [] });
});

test('사람이 넣은 회차 (C4a): 지금 칸 맨 위에 적어도 요약, 예산이 작아도 빠지지 않는다', () => {
  const long = '길게 '.repeat(80);
  const many = Array.from({ length: 10 }, (_, i) =>
    pick(i + 1, { state: 'moved', ask: long, decision: long }),
  );
  const pinned = pick(99, { via: 'pin', state: 'resolved', ask: long, decision: long });
  const got = PlanPack.pack([...many, pinned], 500);
  assert.equal(PlanPack.sectionOf(pinned), 'now');
  assert.ok(got.text.startsWith('## 지금 잇는 것\n- 세션 99'));
  assert.deepEqual(got.placed[0], { index: 10, section: 'now', level: 'summary' });
  const roomy = PlanPack.pack(
    [pick(1, { via: 'pin', excerpt: { ask: '원문', answer: '답', files: [] } })],
    3000,
  );
  assert.equal(roomy.placed[0]?.level, 'raw');
});

test('빠른 모델이 고른 회차 (C5a · C4b): 정해 준 칸에, 모두 한 줄은 넣고 중요한 것부터 자세히', () => {
  assert.equal(PlanPack.sectionOf(pick(1, { via: 'choose', role: 'ref', state: 'open' })), 'ref');
  assert.equal(PlanPack.sectionOf(pick(1, { via: 'choose', role: null })), 'ref');
  const excerpt = { ask: '물음 '.repeat(20), answer: '답 '.repeat(500), files: [] };
  const chosen = (n: number, role: 'now' | 'decided' | 'ref') =>
    pick(n, { via: 'choose', role, ask: '물음 '.repeat(20), excerpt });
  const picks = [
    ...Array.from({ length: 8 }, (_, i) => chosen(i + 1, 'ref')),
    chosen(9, 'decided'),
    chosen(10, 'now'),
  ];
  const levels = (budget: number) => {
    const got = PlanPack.fill(picks, budget);
    assert.ok(got.text.length <= budget, `${got.text.length} > ${budget}`);
    return got.placed.map((p) => p.level);
  };
  assert.deepEqual(
    PlanPack.fill(picks, 4000).placed.map((p) => p.index),
    [9, 8, 0, 1, 2, 3, 4, 5, 6, 7],
    '아무것도 빠지지 않고 지금 → 정한 것 → 참고 차례',
  );
  const tight = levels(900);
  assert.deepEqual([tight.length, tight.at(-1)], [10, 'card'], '모자라면 아래부터 한 줄로');
  const mid = levels(4000);
  const rise = ['card', 'summary', 'raw', 'full'];
  assert.ok(
    mid.every((l, i) => i === 0 || rise.indexOf(l) <= rise.indexOf(mid[i - 1] as string)),
    `위가 아래보다 자세하다: ${mid.join()}`,
  );
  assert.ok(!mid.includes('card'));
  assert.deepEqual(new Set(levels(99_999)), new Set(['full']));
  const full = PlanPack.fill([chosen(1, 'now')], 4000).text;
  const answer = full.split('\n').find((l) => l.includes('마지막 답: ')) ?? '';
  assert.ok(answer.length > 900 && answer.length <= PlanPack.FULL_CUT + 20, String(answer.length));
  assert.deepEqual(PlanPack.fill([], 4000), { text: '', placed: [] });
});

test('빠른 모델 묶음의 사람이 넣은 회차 (C4b): 맨 위, 예산이 작아도 요약. 발췌가 없으면 요약까지', () => {
  const long = '길게 '.repeat(80);
  const pinned = pick(99, { via: 'pin', ask: long, decision: long });
  const got = PlanPack.fill([pick(1, { via: 'choose', role: 'now' }), pinned], 500);
  assert.deepEqual(got.placed[0], { index: 1, section: 'now', level: 'summary' });
  assert.equal(PlanPack.fill([pinned], 100).placed.length, 1);
  assert.equal(PlanPack.fill([pinned], 8000).placed[0]?.level, 'summary');
});

test('예산 단계 (C4b): 첫 값이 기본이고 모두 넘길 수 있는 범위 안', () => {
  for (const kind of ['chat', 'code', 'browser'] as const) {
    assert.equal(PlanPack.STEPS[kind][0], PlanPack.BUDGET[kind]);
    assert.ok(PlanPack.STEPS[kind].every((n) => n >= PlanPack.MIN && n <= PlanPack.MAX));
  }
});

test('고른 회차가 나중에 바뀌었으면 (A1): 원문은 그대로 보이고 바뀐 자리를 붙인다. 이름도', () => {
  const excerpt = { ask: '환불 고쳐 줘 '.repeat(5), answer: '고쳤어요', files: [] };
  const old = pick(1, {
    via: 'choose',
    role: 'now',
    who: '민수',
    excerpt,
    staleBy: { sessionId: 's9', n: 4 },
  });
  const got = PlanPack.fill([old], 4000);
  assert.deepEqual([got.placed[0]?.section, got.placed[0]?.level], ['now', 'full']);
  assert.match(got.text, /^- 세션 1 · 민수 · 회차 1 .*나중에 바뀜 → session_id=s9 회차 4$/m);
  assert.match(got.text, /마지막 답: 고쳤어요/);
  const same = PlanPack.fill([{ ...old, staleBy: { sessionId: 's1', n: 4 } }], 4000).text;
  assert.match(same, /나중에 바뀜 → 같은 세션 회차 4$/m);
});

test('바뀐 자리를 적느라 고른 회차가 빠지지 않는다 (A1)', () => {
  const picks = Array.from({ length: 10 }, (_, i) =>
    pick(i + 1, { via: 'choose', role: 'ref', staleBy: { sessionId: 'x'.repeat(36), n: 1 } }),
  );
  const plain = PlanPack.fill(
    picks.map((p) => ({ ...p, staleBy: null })),
    900,
  );
  const got = PlanPack.fill(picks, 900);
  assert.equal(got.placed.length, plain.placed.length);
  assert.ok(got.text.length <= 900);
  assert.doesNotMatch(got.text, /나중에 바뀜/);
});
