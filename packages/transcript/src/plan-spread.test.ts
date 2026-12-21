import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyMeta, type Line } from './line';
import { PlanQuestionReader } from './plan-question';
import { PlanSpread } from './plan-spread';
import { PlanSurvey } from './plan-survey';

// context 계획 C3a: 관계로 한 걸음 넓히기 (max · 한 걸음 · 지난 것 감점 · 질문 윤곽)

test('퍼짐은 합이 아니라 max, 자기 자신 · 점수 없는 씨앗은 건너뛴다', () => {
  const base = new Map([
    ['a', 10],
    ['b', 4],
    ['z', 0],
  ]);
  const out = PlanSpread.spread(base, [
    { from: 'a', to: 'c', kind: 'chat', strength: 1, label: '' },
    { from: 'b', to: 'c', kind: 'parent', strength: 1, label: '' },
    { from: 'a', to: 'a', kind: 'parent', strength: 1, label: '' },
    { from: 'z', to: 'd', kind: 'parent', strength: 1, label: '' },
  ]);
  assert.equal(out.size, 1);
  const c = out.get('c');
  assert.equal(c?.kind, 'chat');
  assert.ok(Math.abs((c?.add ?? 0) - 0.3 * 0.8 * 10) < 1e-9);
  assert.equal(PlanSpread.why(c as NonNullable<typeof c>), '같은 대화 +2.4');
});

test('질문 윤곽: 둘 이상 겹쳐야, 씨앗의 드문 낱말 몫', () => {
  const idf = new Map([
    ['배포', 1],
    ['캐시', 1],
    ['도커', 2],
  ]);
  assert.equal(PlanSpread.overlap(idf, ['배포']), 0);
  assert.equal(PlanSpread.overlap(idf, ['배포', '도커', '없는말']), 0.75);
  assert.deepEqual(PlanSpread.termsOf('도커 배포를 다시 고쳐 줘 2026'), ['도커', '배포', '고쳐']);
  assert.deepEqual(PlanSpread.termsOf(null), []);
  assert.ok(PlanSpread.rareWord(2, 5) && PlanSpread.rareWord(20, 100));
  assert.ok(
    !PlanSpread.rareWord(1, 100) && !PlanSpread.rareWord(3, 10) && !PlanSpread.rareWord(51, 1000),
  );
});

const NOW = Date.parse('2026-12-21T12:00:00Z');
const at = (day: number, min = 0) =>
  new Date(NOW - (30 - day) * 86_400_000 + min * 60_000).toISOString();
const line = (role: Line['role'], text: string, iso: string, extra: Partial<Line> = {}): Line => ({
  role,
  kind: null,
  tool: null,
  text,
  cut: false,
  at: iso,
  ref: `${role}${iso}${text}`,
  ...extra,
});
const edit = (path: string, iso: string) =>
  line('tool', `Edit ${path} → ok`, iso, { tool: 'Edit' });
const meta = (id: string, parent: string | null = null) => ({
  ...emptyMeta(),
  sourceId: id,
  cwd: '/w',
  title: `세션 ${id}`,
  parent: parent ? { sourceId: parent, kind: 'subagent' as const } : null,
});

const survey = () => {
  const s = new PlanSurvey({ top: 10, perSession: 3 });
  s.add('p.jsonl', 'claude_code', meta('ppp'), [
    line('user', '결제 모듈 리팩토링 시작', at(1)),
    edit('/w/src/pay/billing.ts', at(1, 1)),
  ]);
  s.add('c.jsonl', 'claude_code', meta('ccc', 'ppp'), [
    line('user', '하위 일: 테스트 정리', at(1, 2)),
    line('assistant', '정리했어요', at(1, 3)),
  ]);
  s.add('l.jsonl', 'claude_code', meta('lll'), [
    line('user', '청구서 버그 수정', at(5)),
    edit('/w/src/pay/billing.ts', at(5, 1)),
  ]);
  s.add('x.jsonl', 'claude_code', meta('xxx'), [
    line('user', '환불 정산 흐름 설계', at(3)),
    line('assistant', '설계했어요', at(3, 1)),
  ]);
  s.add('y.jsonl', 'claude_code', meta('yyy'), [
    line('user', '환불 정산 정책 정리', at(4)),
    line('assistant', '정리', at(4, 1)),
  ]);
  return s;
};

test('조사: 부모로 자식 세션 · 나중에 같은 파일을 고친 회차가 들어오고, 옛 회차는 감점', () => {
  const s = survey();
  const q = PlanQuestionReader.read({ q: '리팩토링' }, NOW);
  const before = s.ask(q, NOW, false);
  assert.deepEqual(
    before.picks.map((p) => p.session.sourceId),
    ['ppp'],
  );
  const after = s.ask(q, NOW);
  const ids = after.picks.map((p) => p.session.sourceId);
  assert.ok(ids.includes('ccc'), '부모 · 자식');
  assert.ok(ids.includes('lll'), '나중에 고침');
  const seed = after.picks.find((p) => p.session.sourceId === 'ppp');
  assert.ok(seed?.why.extra?.some((w) => w.startsWith('나중에 바뀜 file:src/pay/billing.ts')));
  assert.ok((seed?.score ?? 0) < (before.picks[0]?.score ?? 0), '지난 것은 감점');
  const child = after.picks.find((p) => p.session.sourceId === 'ccc');
  assert.ok(child?.why.extra?.[0]?.startsWith('부모·자식 세션 +'));
});

test('조사: 비슷한 질문의 세션이 질문 윤곽으로 이어진다', () => {
  const s = survey();
  const after = s.ask(PlanQuestionReader.read({ q: '흐름' }, NOW), NOW);
  const y = after.picks.find((p) => p.session.sourceId === 'yyy');
  assert.ok(y, '환불 정책 세션');
  assert.ok(y?.why.extra?.some((w) => w.startsWith('비슷한 질문')));
});
