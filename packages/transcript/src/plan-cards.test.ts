import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { type CardSession, PlanCards } from './plan-cards';

const NOW = new Date(2026, 11, 22, 8, 50).getTime();
const at = (month: number, day: number) => new Date(2026, month - 1, day, 12).getTime();
const session = (
  sessionId: string,
  asks: string[],
  more: Partial<CardSession> = {},
): CardSession => ({
  sessionId,
  startAt: at(12, 1),
  endAt: at(12, 3),
  count: asks.length,
  turns: asks.map((ask, i) => ({ n: i + 1, at: at(12, 1), ask })),
  ...more,
});

describe('PlanCards (C5a)', () => {
  test('세션 줄: 번호 · 기간 · 회차 수 · 사람이 한 말. 짧은 승인은 빼고 번호가 세션을 가리킨다', () => {
    const got = PlanCards.sessions(
      [session('a', ['캘린더 만들자', '진행', '커밋해줘', '알림도 넣자']), session('b', ['진행'])],
      [],
      NOW,
    );
    const [a, b] = got.text.split('\n');
    assert.equal(a, 's1 | 12-01~12-03 | 회차 4 | 캘린더 만들자 / 알림도 넣자');
    assert.equal(b, 's2 | 12-01~12-03 | 회차 1 | (한 말 없음)');
    assert.deepEqual(got.refs, [
      { ref: 's1', sessionId: 'a', n: null },
      { ref: 's2', sessionId: 'b', n: null },
    ]);
  });

  test('팀이면 세션 줄과 회차 목록 머리에 누구의 세션인지 적는다 (A1)', () => {
    const s = session('a', ['캘린더 만들자'], { who: '민수(나)' });
    assert.match(
      PlanCards.sessions([s], [], NOW).text,
      /^s1 \| 민수\(나\) \| 12-01~12-03 \| 회차 1/,
    );
    assert.match(PlanCards.turns([s], 4000).text, /^## s1 \(민수\(나\) · 회차 1\)\n/);
  });

  test('예산이 작아도 새 말의 낱말이 나온 말(★)은 늘 넣고 그 둘레를 보인다', () => {
    const asks = Array.from({ length: 60 }, (_, i) => `다른 일 ${i}`);
    asks[31] = `${'앞말 '.repeat(20)}뉴스레터 지워. 그냥 프로젝트로`;
    const { text } = PlanCards.sessions([session('a', asks)], ['뉴스레터'], NOW, 100);
    assert.match(text, /★….*뉴스레터 지워/);
    assert.ok(text.length < 400, text);
  });

  test('이어진 세션은 목록에 있는 것만 번호로', () => {
    const links = [
      { sessionId: 'b', why: '같은 대화' },
      { sessionId: 'zzz', why: '하위 세션' },
    ];
    const { text } = PlanCards.sessions(
      [session('a', ['하나'], { links }), session('b', ['둘'])],
      [],
      NOW,
    );
    assert.match(text, /^s1 \| .* \| 이어짐 s2\(같은 대화\) \| 하나$/m);
    assert.doesNotMatch(text, /하위 세션/);
  });

  test('회차 줄: 추린 회차에 때 · 판정 · 답 · 만진 것', () => {
    const asks = Array.from({ length: 100 }, (_, i) => (i === 40 ? '벡터를 뺄까' : `일 ${i}`));
    const [kept] = PlanCards.keep([session('a', asks)], ['벡터'], 2400);
    assert.ok(kept);
    const ns = kept.turns.map((t) => t.n);
    assert.ok(ns.includes(41) && ns.includes(100) && ns.includes(1), String(ns));
    assert.ok(ns.length <= 14);
    const turn = kept.turns.find((t) => t.n === 41);
    assert.ok(turn);
    const { text, refs } = PlanCards.turns(
      [
        {
          ...kept,
          turns: [{ ...turn, decision: '뺐어요', state: 'resolved', touched: ['db/Dockerfile'] }],
        },
      ],
      NOW,
    );
    assert.equal(
      text,
      '## s1 (회차 100)\ns1.41 | 12-01 | 해결 | 벡터를 뺄까 → 뺐어요 | db/Dockerfile',
    );
    assert.deepEqual(refs, [{ ref: 's1.41', sessionId: 'a', n: 41 }]);
  });

  test('지난해 날짜에는 연도를, 지금은 요일까지', () => {
    const old = session('a', ['x'], { startAt: new Date(2025, 0, 2).getTime(), endAt: null });
    assert.match(PlanCards.sessions([old], [], NOW).text, /\| 2025-01-02 \|/);
    assert.equal(PlanCards.clock(NOW), '2026-12-22 (화) 08:50');
  });

  test('목록에 싣지 못한 옛 세션이 있으면 끝에 수를 적는다', () => {
    const { text } = PlanCards.sessions([session('a', ['위키'])], [], NOW, undefined, 7);
    assert.match(text, /\n\(목록에 없는 옛 세션 7개\)$/);
  });

  test('승인 · 마무리 시키기는 고를 것이 없는 말', () => {
    for (const say of ['진행', '응 커밋해줘', 'main에 머지해줘', '푸시해줘'])
      assert.equal(PlanCards.isApproval(say), true, say);
    for (const say of [
      '캘린더 어떻게 됐지',
      '진행하는데 어디를 검색해야 할지 임베딩부터 다시 봐줘',
    ])
      assert.equal(PlanCards.isApproval(say), false, say);
  });
});
