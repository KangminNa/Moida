import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { type CardSession, PlanCards } from './plan-cards';
import { type CardNote, type PackNote, PlanNotes } from './plan-notes';
import { type PackPick, PlanPack } from './plan-pack';

const NOW = Date.parse('2026-12-22T00:00:00Z');
const AT = Date.parse('2026-12-01T00:00:00Z');
const note = (n: number, text: string, kind: CardNote['kind'] = 'made'): CardNote => ({
  kind,
  text,
  n,
});
const session = (sessionId: string, asks: string[], notes: CardNote[] = []): CardSession => ({
  sessionId,
  startAt: AT,
  endAt: AT,
  count: asks.length,
  turns: asks.map((ask, i) => ({ n: i + 1, at: AT, ask })),
  notes,
});

describe('지난 세션의 결론 (13장)', () => {
  test('세션 줄 아래에 결론을 붙이고, 없는 세션은 그대로다', () => {
    const { text } = PlanCards.sessions(
      [
        session(
          'a',
          ['뉴스레터 빼자', '진행'],
          [note(2, '뉴스레터를 지웠다', 'removed'), note(2, '프로젝트로 바꿨다')],
        ),
        session('b', ['알림 넣자']),
      ],
      [],
      NOW,
    );
    const rows = text.split('\n');
    assert.equal(rows[1], '  결론: [지움] 뉴스레터를 지웠다 / [만듦] 프로젝트로 바꿨다');
    assert.match(rows[2] ?? '', /^s2 \|/);
    assert.equal(rows.length, 3);
  });

  test('자리가 모자라면 낱말이 나온 줄 → 지움 → 나중 회차를 세션마다 돌아가며 싣는다', () => {
    const lists = [
      [note(1, '검색창을 둥글게'), note(2, '카드를 만들었다'), note(3, '목록을 만들었다')],
      [note(1, '메뉴를 지웠다', 'removed'), note(9, '화면을 만들었다')],
    ];
    const one = PlanNotes.fit(lists, ['검색창'], 34);
    assert.deepEqual(
      one.map((l) => l.map((n) => n.text)),
      [['검색창을 둥글게'], ['메뉴를 지웠다']],
    );
    assert.deepEqual(PlanNotes.fit(lists, [], 10_000), lists, '넉넉하면 모두, 원래 차례로');
  });

  test('회차 목록: 결론의 근거 회차는 늘 남고, 결론 끝에 그 번호를 적는다', () => {
    const asks = Array.from({ length: 80 }, (_, i) => `다른 일 ${i}`);
    asks[36] = '진행';
    const kept = PlanCards.keep(
      [session('a', asks, [note(37, '탭을 없앴다', 'removed')])],
      [],
      1200,
    );
    assert.ok(kept[0]?.turns.some((t) => t.n === 37));
    const { text } = PlanCards.turns(kept, NOW);
    assert.match(text, /^## s1 \(회차 80\)\n결론: \[지움\] 탭을 없앴다 \(s1\.37\)\ns1\.1 /);
  });

  describe('묶음', () => {
    const pack = (n: number, text: string, sessionId = 'a'): PackNote => ({
      ...note(n, text),
      sessionId,
      title: '콘솔 고치기',
      at: AT,
    });
    const pick = (n: number, sessionId = 'a'): PackPick => ({
      sessionId,
      who: null,
      title: '콘솔 고치기',
      n,
      from: n,
      to: n,
      at: AT,
      state: null,
      ask: '독을 옮기자',
      decision: '왼쪽으로 옮겼어요',
      why: [],
      via: 'choose',
      role: 'now',
      edge: null,
      staleBy: null,
      excerpt: { ask: '독을 옮기자', answer: '왼쪽으로 옮겼어요. '.repeat(60), files: [] },
    });

    test('결론이 맨 앞이고 원래 대화가 뒤따른다. 고른 회차가 근거인 줄이 먼저다', () => {
      const { text, placed } = PlanPack.fill([pick(4)], 4000, [
        pack(1, '독을 아래에 만들었다'),
        pack(4, '독을 왼쪽으로 옮겼다'),
      ]);
      assert.match(
        text,
        /^## 지난 세션의 결론\n- 콘솔 고치기 \(2026-12-01\) session_id=a\n {2}- \[만듦\] 독을 왼쪽으로 옮겼다 \(회차 4\)\n {2}- .*아래에/,
      );
      assert.equal(placed.length, 1);
      assert.ok(text.indexOf('왼쪽으로 옮겼어요') > text.indexOf('아래에 만들었다'));
      assert.ok(text.length <= 4000);
    });

    test('결론은 예산의 45%까지만, 고른 회차가 없거나 결론이 없으면 예전과 같다', () => {
      const many = Array.from({ length: 40 }, (_, i) =>
        pack(i + 1, `결론 ${i} ${'가'.repeat(60)}`),
      );
      const { text } = PlanPack.fill([pick(4)], 2000, many);
      const head = text.slice(0, text.indexOf('\n## ', 5));
      assert.ok(head.length <= 2000 * PlanNotes.SHARE, String(head.length));
      assert.ok(text.length <= 2000);
      assert.deepEqual(PlanPack.fill([], 2000, many), PlanPack.fill([], 2000));
      assert.doesNotMatch(PlanPack.fill([pick(4)], 2000).text, /결론/);
    });
  });
});
