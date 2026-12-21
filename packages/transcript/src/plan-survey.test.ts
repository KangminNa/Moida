import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyMeta, type Line } from './line';
import { PlanQuestionReader } from './plan-question';
import { PlanSurvey } from './plan-survey';
import { SpanSplitter } from './spans';
import { TargetExtractor } from './targets';

// context 계획 C0: 구간 나누기 · 질문 읽기 · 점수와 상한 · 정답 견주기

const NOW = Date.parse('2026-12-21T12:00:00Z');
const at = (min: number) => new Date(NOW - 60 * DAY_MIN * 60_000 + min * 60_000).toISOString();
const DAY_MIN = 60 * 24;
const line = (role: Line['role'], text: string, min: number, extra: Partial<Line> = {}): Line => ({
  role,
  kind: null,
  tool: null,
  text,
  cut: false,
  at: at(min),
  ref: `${role}${min}${text}`,
  ...extra,
});
const bash = (cmd: string, min: number) => line('tool', `Bash ${cmd} → ok`, min, { tool: 'Bash' });

test('구간: 빈 시간이 gap분을 넘거나 compact 요약이 오면 끊고, 첫 사람 말을 이름으로', () => {
  const lines = [
    line('user', '첫 일', 0),
    line('assistant', '네', 1),
    line('user', '다음 일', 40),
    line('summary', '요약', 41),
    line('assistant', '이어서', 42),
  ];
  const spans = new SpanSplitter(15).split(lines, TargetExtractor.from(lines, { cwd: null }));
  assert.deepEqual(
    spans.map((s) => [s.from, s.to, s.asks, s.ask]),
    [
      [1, 2, 1, '첫 일'],
      [3, 3, 1, '다음 일'],
      [4, 5, 0, null],
    ],
  );
  assert.equal(new SpanSplitter(60).split(lines).length, 2);
});

test('구간마다 대상을 모으고 같은 열쇠는 무게를 더한다', () => {
  const lines = [
    line('user', 'a', 0),
    bash('pnpm check', 1),
    bash('pnpm check', 2),
    line('user', 'b', 30),
    bash('git push', 31),
  ];
  const spans = new SpanSplitter(15).split(lines, TargetExtractor.from(lines, { cwd: null }));
  assert.deepEqual(
    spans[0]?.targets.map((t) => [t.key, t.weight]),
    [['pnpm check', 2]],
  );
  assert.deepEqual(
    spans[1]?.targets.map((t) => t.key),
    ['git push'],
  );
});

test('질문 읽기: 조사 · 뜻 없는 말을 빼고, 주소 · 파일 · 저장소 · 호스트를 대상으로, 기간 말', () => {
  const q = PlanQuestionReader.read(
    {
      q: '이번 주 bucketplace.com에서 job-run.ts를 KangminNa/Moida 저장소에 고친 거 알려줘',
      terms: ['ENOENT'],
    },
    NOW,
  );
  assert.deepEqual(q.targets, [
    { kind: 'site', key: 'bucketplace.com' },
    { kind: 'file', key: 'job-run.ts' },
    { kind: 'repo', key: 'kangminna/moida' },
  ]);
  assert.ok(
    q.terms.includes('ENOENT') && q.terms.includes('저장소') && !q.terms.includes('알려줘'),
  );
  assert.ok(q.window && q.window.since < NOW && q.window.until > NOW);
  assert.equal(PlanQuestionReader.read({ q: 'penpot 지운 것' }, NOW).window, null);
  assert.throws(() => PlanQuestionReader.read({ q: ' ' }, NOW), /비었어요/);
});

const survey = () => {
  const s = new PlanSurvey([15], { top: 3, perSession: 2 });
  const meta = (id: string, cwd: string) => ({
    ...emptyMeta(),
    sourceId: id,
    cwd,
    title: `세션 ${id}`,
  });
  s.add('a.jsonl', 'claude_code', meta('aaa', '/w/app'), [
    line('user', '러너 고쳐', 0),
    line('tool', 'Edit /w/app/apps/runner/src/job-run.ts → ok', 1, { tool: 'Edit' }),
    line('user', 'ENOENT 또 나', 30),
    line('assistant', 'ENOENT ENOENT', 31),
    line('user', '다른 일', 90),
    line('assistant', 'ENOENT', 91),
  ]);
  s.add('b.jsonl', 'claude_code', meta('bbb', '/w/other'), [
    line('user', '사이트 보기', 0),
    bash('curl https://bucketplace.com/post/1', 1),
  ]);
  return s;
};

test('점수: 대상 일치가 낱말보다 앞서고, 세션마다 상한, 증거 없는 구간은 빠진다', () => {
  const q = PlanQuestionReader.read({ q: 'job-run.ts ENOENT' }, NOW);
  const a = survey().ask(q, 15, NOW);
  assert.deepEqual(
    a.picks.map((p) => [p.session.sourceId, p.span.from]),
    [
      ['aaa', 1],
      ['aaa', 3],
    ],
  );
  assert.equal(a.more, 1);
  assert.deepEqual(a.picks[0]?.why.targets, ['file apps/runner/src/job-run.ts']);
});

test('질문 낱말이 대상 열쇠에 들어도 맞힌다 (bucketplace → site bucketplace.com/post)', () => {
  const a = survey().ask(PlanQuestionReader.read({ q: 'bucketplace 본 것' }, NOW), 15, NOW);
  assert.deepEqual(a.picks[0]?.why.targets, ['site bucketplace.com/post']);
});

test('정답 견주기: 세션 id 앞부분 · 파일 키 · 제목, 놓친 정답', () => {
  const q = PlanQuestionReader.read({ q: 'ENOENT', expect: ['aaa', 'b.jsonl', '없는 세션'] }, NOW);
  const a = survey().ask(q, 15, NOW);
  assert.equal(a.recall, 1 / 3);
  assert.equal(a.precision, 1);
  assert.deepEqual(a.missed, ['b.jsonl', '없는 세션']);
});

test('기간이 있으면 그 밖의 구간은 빼고, 증거가 없어도 기간 안이면 후보', () => {
  const s = survey();
  const q = PlanQuestionReader.read({ q: '최근 일' }, NOW);
  assert.equal(s.ask(q, 15, NOW).picks.length, 0);
  q.window = { since: Date.parse(at(-1)), until: Date.parse(at(60)) };
  assert.ok(s.ask(q, 15, NOW).picks.length > 0);
});

test('저절로 만든 질문: 대상 · 제목으로 자기 세션을 찾는다', () => {
  const r = survey().selfCheck(2, 15, NOW);
  assert.equal(r.asked, 2);
  assert.equal(r.byTarget, 1);
});
