import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyMeta, type Line } from './line';
import { PlanQuestionReader } from './plan-question';
import { PlanSurvey } from './plan-survey';

// context 계획 C0: 질문 읽기 · 점수와 상한 · 정답 견주기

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
  const now = new Date(2026, 11, 22, 9).getTime();
  const dayOf = (text: string, at = now) => {
    const w = PlanQuestionReader.read({ q: text }, at).window;
    return w && [new Date(w.since).toDateString(), w.until - w.since];
  };
  const DAY = 86_400_000;
  assert.deepEqual(dayOf('12월 6일 시간로그'), ['Sun Dec 06 2026', DAY]);
  assert.deepEqual(dayOf('2026-12-06에 뭐 했지'), ['Sun Dec 06 2026', DAY]);
  assert.deepEqual(dayOf('그저께 한 일'), ['Sun Dec 20 2026', DAY]);
  assert.deepEqual(dayOf('12월 6일', new Date(2027, 0, 5).getTime()), ['Sun Dec 06 2026', DAY]);
  assert.equal(dayOf('12월 25일까지 해줘'), null, '앞날은 기간이 아니다');
  assert.equal(dayOf('2월 31일'), null);
  assert.throws(() => PlanQuestionReader.read({ q: ' ' }, NOW), /비었어요/);
});

const survey = () => {
  const s = new PlanSurvey({ top: 3, perSession: 2 });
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

test('점수: 대상 일치가 낱말보다 앞서고, 세션마다 상한, 증거 없는 회차는 빠진다', () => {
  const q = PlanQuestionReader.read({ q: 'job-run.ts ENOENT' }, NOW);
  const a = survey().ask(q, NOW);
  assert.deepEqual(
    a.picks.map((p) => [p.session.sourceId, p.turn.from]),
    [
      ['aaa', 1],
      ['aaa', 3],
    ],
  );
  assert.equal(a.more, 1);
  assert.deepEqual(a.picks[0]?.why.targets, ['file apps/runner/src/job-run.ts']);
});

test('질문 낱말이 대상 열쇠에 들어도 맞힌다 (bucketplace → site bucketplace.com/post)', () => {
  const a = survey().ask(PlanQuestionReader.read({ q: 'bucketplace 본 것' }, NOW), NOW);
  assert.deepEqual(a.picks[0]?.why.targets, ['site bucketplace.com/post']);
});

test('정답 견주기: 세션 id 앞부분 · 파일 키 · 제목, 놓친 정답', () => {
  const q = PlanQuestionReader.read({ q: 'ENOENT', expect: ['aaa', 'b.jsonl', '없는 세션'] }, NOW);
  const a = survey().ask(q, NOW);
  assert.equal(a.recall, 1 / 3);
  assert.equal(a.precision, 1);
  assert.deepEqual(a.missed, ['b.jsonl', '없는 세션']);
});

test('기간이 있으면 그 밖의 회차는 빼고, 증거가 없어도 기간 안이면 후보', () => {
  const s = survey();
  const q = PlanQuestionReader.read({ q: '최근 일' }, NOW);
  assert.equal(s.ask(q, NOW).picks.length, 0);
  q.window = { since: Date.parse(at(-1)), until: Date.parse(at(60)) };
  assert.ok(s.ask(q, NOW).picks.length > 0);
});

test('저절로 만든 질문: 대상 · 제목으로 자기 세션을 찾는다', () => {
  const r = survey().selfCheck(2, NOW);
  assert.equal(r.asked, 2);
  assert.equal(r.byTarget, 1);
});
