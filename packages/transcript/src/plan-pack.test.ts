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
  assert.equal(PlanPack.budgetOf('code'), 5000);
  assert.equal(PlanPack.budgetOf('chat', 99999), 8000);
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

test('빠른 모델이 고른 회차 (C5a): 정해 준 칸에 들어가고, 몫은 고른 칸끼리 나눠 모두 쓴다', () => {
  assert.equal(PlanPack.sectionOf(pick(1, { via: 'choose', role: 'ref', state: 'open' })), 'ref');
  assert.equal(PlanPack.sectionOf(pick(1, { via: 'choose', role: null })), 'ref');
  const picks = Array.from({ length: 8 }, (_, i) => pick(i, { via: 'choose', role: 'ref' }));
  const shares = PlanPack.sharesFor(['ref']);
  assert.deepEqual(shares, { now: 0, decided: 0, similar: 0, ref: 1 });
  assert.equal(PlanPack.pack(picks, 3000, shares).placed.length, 8);
  assert.deepEqual(PlanPack.sharesFor([]), { now: 0, decided: 0, similar: 0, ref: 0 });
});
