import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RunBoard } from './run-board';
import type { ScriptSpec, StepSpec } from './script';
import { StepLabel } from './step-label';

const SCRIPT: ScriptSpec = {
  goal: '결재 올리기',
  scope: { hands: ['browser'] },
  steps: [
    {
      kind: 'exact',
      hand: 'browser',
      verb: 'open',
      args: { url: 'https://groupware.corp.com/new' },
    },
    {
      kind: 'exact',
      hand: 'browser',
      verb: 'press',
      args: { role: 'button', name: '결재선 선택' },
    },
    { kind: 'intent', text: '첨부를 올린다' },
  ],
  limits: { seconds: 60, retries: 1, l2_turns: 3 },
};

test('단계 이름: 쓰는 글 · 고르는 값은 싣지 않는다', () => {
  assert.equal(StepLabel.of(SCRIPT.steps[0] as StepSpec), 'groupware.corp.com 열기');
  assert.equal(StepLabel.of(SCRIPT.steps[1] as StepSpec), "'결재선 선택' 누르기");
  assert.equal(StepLabel.of(SCRIPT.steps[2] as StepSpec), '첨부를 올린다');
  const typed = StepLabel.exact({
    hand: 'browser',
    verb: 'type',
    args: { role: 'textbox', name: '메모', text: '비밀 내용 1234' },
  });
  assert.equal(typed, "'메모' 칸에 쓰기");
  assert.doesNotMatch(
    StepLabel.exact({ hand: 'browser', verb: 'select', args: { value: '카드 9999' } }),
    /9999/,
  );
  assert.equal(StepLabel.exact({ hand: 'browser', verb: 'tab', args: { index: 1 } }), '2번 탭으로');
  assert.equal(StepLabel.exact({ hand: 'files', verb: 'read' }), '파일 읽기');
  assert.equal(
    StepLabel.exact({ hand: 'desktop', verb: 'open', args: { app: 'notepad' } }),
    'notepad 열기',
  );
  assert.doesNotMatch(
    StepLabel.exact({ hand: 'desktop', verb: 'type', args: { text: '비밀 9999' } }),
    /9999/,
  );
  assert.ok(StepLabel.of({ kind: 'intent', text: 'ㄱ'.repeat(200) }).length <= 80);
});

test('이어서 할 동작은 비밀값 모양을 가리고, 다음 단계로 가면 비운다', () => {
  const board = new RunBoard({ changed: () => {} });
  board.plan('s1', [{ label: '등록 누르기', state: 'now' }]);
  const none = board.run;
  assert.equal(none, null);
  board.started('s1', SCRIPT, false);
  board.plan('s1', [
    { label: '등록 누르기', state: 'done' },
    { label: `메모에 ghp_${'a1B2c3D4e5'.repeat(4).slice(0, 36)} 쓰기`, state: 'now' },
  ]);
  assert.equal(board.run?.acts[0]?.label, '등록 누르기');
  assert.match(board.run?.acts[1]?.label ?? '', /^메모에 \[비밀 \w+\] 쓰기$/);
  board.event('s1', 'step.start', { step: 1 });
  assert.deepEqual(board.run?.acts, []);
});

test('단계가 나아가고 끝나면 오늘로 옮긴다', () => {
  const changes: string[] = [];
  const board = new RunBoard({ changed: (what) => changes.push(what) });
  board.started('s1', SCRIPT, false);
  assert.deepEqual(
    board.run?.steps.map((s) => s.state),
    ['next', 'next', 'next'],
  );
  board.event('s1', 'step.start', { step: 0 });
  board.event('s1', 'step.done', { step: 0, ms: 3 });
  board.event('s1', 'step.start', { step: 1 });
  assert.deepEqual(
    board.run?.steps.map((s) => s.state),
    ['done', 'now', 'next'],
  );
  board.event('s1', 'script.end', { status: 'done', summary: '마쳤어요' });
  assert.equal(board.run, null);
  assert.equal(board.today[0]?.goal, '결재 올리기');
  assert.equal(board.today[0]?.outcome, 'done');
  assert.ok(changes.includes('today'));
});

test('미리 보기는 보이지 않고, 거절은 declined', () => {
  const board = new RunBoard({ changed: () => {} });
  board.started('dry', SCRIPT, true);
  assert.equal(board.run, null);
  board.started('s2', SCRIPT, false);
  board.event('s2', 'step.fail', { step: 1, code: 'declined', message: '거절' });
  board.event('s2', 'script.end', { status: 'stopped' });
  assert.equal(board.today[0]?.outcome, 'declined');
});

test('Moda의 답은 물은 자리부터 단계를 바꾼다', () => {
  const board = new RunBoard({ changed: () => {} });
  board.started('s3', SCRIPT, false);
  board.event('s3', 'step.done', { step: 0 });
  board.event('s3', 'step.fail', { step: 1, code: 'not_found' });
  board.event('s3', 'escalate', { step: 1, question: '없어요' });
  board.replied('s3', [{ kind: 'intent', text: '결재선 단추를 찾아 누른다' }]);
  assert.deepEqual(
    board.run?.steps.map((s) => s.label),
    ['groupware.corp.com 열기', '결재선 단추를 찾아 누른다'],
  );
});

test('오늘은 20개까지', () => {
  const board = new RunBoard({ changed: () => {} });
  for (let i = 0; i < 25; i++) {
    board.started(`r${i}`, { ...SCRIPT, goal: `일 ${i}` }, false);
    board.event(`r${i}`, 'script.end', { status: 'failed' });
  }
  assert.equal(board.today.length, RunBoard.TODAY_MAX);
  assert.equal(board.today[0]?.goal, '일 24');
});

test('창이 열려 있을 때만 화면을 찍는다', async () => {
  let shots = 0;
  const board = new RunBoard({
    changed: () => {},
    shotMs: 0,
    thumb: async () => {
      shots += 1;
      return 'data:image/jpeg;base64,AAAA';
    },
  });
  board.started('s4', SCRIPT, false);
  board.event('s4', 'step.done', { step: 0 });
  await new Promise((r) => setImmediate(r));
  assert.equal(shots, 0);
  board.watch(true);
  await new Promise((r) => setImmediate(r));
  assert.equal(shots, 1);
  assert.equal(board.run?.shot, 'data:image/jpeg;base64,AAAA');
});

test('화면 일을 못 끝냈으면 스크립트가 끝났어도 오늘에는 실패로 (D1c-1)', () => {
  const board = new RunBoard({ changed: () => {} });
  board.started('s1', SCRIPT, false);
  board.event('s1', 'script.end', { status: 'done', did: { done: false, why: 'loop' } });
  assert.equal(board.today[0]?.outcome, 'failed');
});
