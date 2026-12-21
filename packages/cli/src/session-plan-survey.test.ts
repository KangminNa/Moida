import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { SessionFiles } from './session-files';
import { type PlanSurveyOptions, SessionPlanSurveyCommand } from './session-plan-survey.command';
import { CliError, Terminal } from './terminal';

// moida session plan-survey (context 계획 C0): 가짜 홈의 세션 파일과 질문 파일로 고르기 · 견주기를 돌린다

class FakeTerminal extends Terminal {
  readonly out: string[] = [];
  override say(line = ''): void {
    this.out.push(line);
  }
}

let home: string;
const put = (path: string, text: string) => {
  const full = join(home, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, text);
  return full;
};
const claude = (uuid: string, at: string, message: object, extra: object = {}) =>
  JSON.stringify({ uuid, sessionId: 's1', timestamp: at, cwd: '/w/app', ...message, ...extra });

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'moida-plan-'));
  put(
    '.claude/projects/-w-app/s1.jsonl',
    [
      claude('1', '2026-12-20T01:00:00Z', {
        type: 'user',
        message: { role: 'user', content: 'ENOENT 고쳐 줘' },
      }),
      claude('2', '2026-12-20T01:01:00Z', {
        type: 'assistant',
        message: {
          role: 'assistant',
          content: [
            { type: 'tool_use', id: 't1', name: 'Edit', input: { file_path: '/w/app/src/cli.ts' } },
          ],
        },
      }),
      claude('3', '2026-12-20T01:02:00Z', {
        type: 'user',
        message: {
          role: 'user',
          content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }],
        },
      }),
    ].join('\n'),
  );
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

const opts = (over: Partial<PlanSurveyOptions> = {}): PlanSurveyOptions => ({
  questions: null,
  tool: null,
  since: null,
  turns: null,
  top: null,
  self: '1',
  now: '2026-12-21T00:00:00Z',
  json: false,
  ...over,
});

test('질문마다 고른 회차 · 맞은 대상 · 정답 견주기를 보인다', async () => {
  const questions = put(
    'q.json',
    JSON.stringify([{ q: 'cli.ts ENOENT 고친 거', expect: ['s1'], axis: '오류' }]),
  );
  const terminal = new FakeTerminal();
  await new SessionPlanSurveyCommand(terminal, new SessionFiles({}, home)).run(opts({ questions }));
  const text = terminal.out.join('\n');
  assert.match(text, /세션 1개/);
  assert.match(text, /\[1\] cli\.ts ENOENT 고친 거 {2}\(오류\)/);
  assert.match(text, /정답 1\.00 · 정밀도 1\.00/);
  assert.match(text, /file src\/cli\.ts · .*ENOENT 1/);
});

test('--json은 회차 판정의 몫과 고른 회차를 담는다', async () => {
  const questions = put('q.json', JSON.stringify([{ q: 'ENOENT' }]));
  const terminal = new FakeTerminal();
  await new SessionPlanSurveyCommand(terminal, new SessionFiles({}, home)).run(
    opts({ questions, json: true }),
  );
  const report = JSON.parse(terminal.out.join('\n'));
  assert.deepEqual(report.turns, { count: 1, states: { open: 1 } });
  assert.equal(report.questions[0].picks[0].ask, 'ENOENT 고쳐 줘');
  assert.equal(report.self.asked, 1);
});

test('--turns는 판정 표본을 보인다', async () => {
  const terminal = new FakeTerminal();
  await new SessionPlanSurveyCommand(terminal, new SessionFiles({}, home)).run(
    opts({ turns: '5' }),
  );
  assert.match(terminal.out.join('\n'), /\[미정\] ENOENT 고쳐 줘 ⇒ - · 마지막 회차/);
});

test('질문 파일 · 숫자 · 날짜가 잘못되면 알려 준다', async () => {
  const run = (over: Partial<PlanSurveyOptions>) =>
    new SessionPlanSurveyCommand(new FakeTerminal(), new SessionFiles({}, home)).run(opts(over));
  await assert.rejects(run({ questions: put('a.json', '{') }), /질문 파일을 읽지 못했어요/);
  await assert.rejects(run({ questions: put('b.json', '[]') }), /배열이에요/);
  await assert.rejects(run({ questions: put('c.json', '[{"x":1}]') }), /질문 1에 q/);
  await assert.rejects(run({ turns: 'a' }), CliError);
  await assert.rejects(run({ now: '어제' }), /--now는 날짜/);
});

test('질문 파일이 없으면 셈만 보이고 쓰는 법을 알린다', async () => {
  const terminal = new FakeTerminal();
  await new SessionPlanSurveyCommand(terminal, new SessionFiles({}, home)).run(opts());
  assert.match(terminal.out.join('\n'), /질문 파일을 주면/);
});
