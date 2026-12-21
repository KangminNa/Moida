import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Line } from './line';
import { TargetExtractor } from './targets';
import { type Turn, TurnSplitter, TurnState } from './turns';

// 회차 (C1): 사람 말 하나 ~ 다음 사람 말 앞. 사실만 담고 판정은 읽을 때

let n = 0;
const line = (role: Line['role'], text: string, extra: Partial<Line> = {}): Line => ({
  role,
  kind: null,
  tool: null,
  text,
  cut: false,
  at: `2026-12-21T00:${String(n % 60).padStart(2, '0')}:00Z`,
  ref: `r${n++}`,
  ...extra,
});
const edit = (file: string, id: string) =>
  line('tool', `Edit ${file} → ok`, { tool: 'Edit', ref: `tool:${id}` });
const error = (id: string) =>
  line('signal', 'Bash 실패', { kind: 'tool_error', tool: 'Bash', ref: `${id}:error` });
const split = (lines: Line[], open: Turn | null = null, first = 1) =>
  TurnSplitter.continue(open, lines, TargetExtractor.from(lines, { cwd: '/w' }, first), first);

test('사람 말마다 새 회차, 첫 사람 말 앞의 줄은 1회차, 틀 글은 사람 말이 아니다', () => {
  const turns = split([
    line('assistant', '준비'),
    line('user', '러너 고쳐 줘'),
    line('user', '<command-name>/clear</command-name>'),
    edit('/w/a.ts', 'e1'),
    line('assistant', '고쳤어요'),
    line('user', '진행'),
  ]);
  assert.deepEqual(
    turns.map((t) => [t.n, t.from, t.to, t.ask, t.decision]),
    [
      [1, 1, 5, '러너 고쳐 줘', '고쳤어요'],
      [2, 6, 6, '진행', null],
    ],
  );
  assert.deepEqual(
    turns[0]?.targets.map((t) => `${t.verb} ${t.key} ${t.hits}`),
    ['write a.ts 1'],
  );
});

test('이어 먹여도 한 번에 먹인 것과 같다', () => {
  const lines = [
    line('user', '첫 일'),
    edit('/w/a.ts', 'a'),
    edit('/w/a.ts', 'b'),
    line('user', '둘째 일'),
    edit('/w/b.ts', 'c'),
  ];
  const whole = split(lines);
  const head = split(lines.slice(0, 2));
  const tail = split(lines.slice(2), head.at(-1) ?? null, 3);
  assert.deepEqual([...head.slice(0, -1), ...tail], whole);
  assert.equal(whole[0]?.targets[0]?.weight, 6);
  assert.equal(whole[0]?.targets[0]?.hits, 2);
});

test('실패 · 멈춤: 실패 수, 마지막 도구 줄이 실패했나, 실패한 대상', () => {
  const [one, two] = split([
    line('user', '돌려 줘'),
    line('tool', 'Bash pnpm test → 실패', { tool: 'Bash', ref: 'tool:x' }),
    error('x'),
    line('user', '다시'),
    line('tool', 'Bash pnpm test → 실패', { tool: 'Bash', ref: 'tool:y' }),
    error('y'),
    edit('/w/a.ts', 'z'),
    line('signal', '회차가 멈춤', { kind: 'interrupted' }),
  ]);
  assert.deepEqual([one?.errors, one?.endedFailed, one?.interrupted], [1, true, false]);
  assert.deepEqual([two?.errors, two?.endedFailed, two?.interrupted], [1, false, true]);
  assert.equal(one?.targets[0]?.failed, 1);
});

const turn = (ask: string | null, keys: string[], extra: Partial<Turn> = {}) => ({
  ask,
  endedFailed: false,
  interrupted: false,
  targets: keys.map((key) => ({ kind: 'file' as const, key })),
  ...extra,
});

test('판정: 승인 · 고침 · 실패 뒤 같은 대상 · 이어감 · 넘어감 · 마지막', () => {
  const a = turn('러너 고쳐', ['a.ts', 'b.ts']);
  const state = (t: ReturnType<typeof turn>, next: ReturnType<typeof turn> | null) =>
    TurnState.of(t, next).state;
  assert.equal(state(a, turn('이대로 진행', [])), 'resolved');
  assert.equal(state(a, turn('아니 그게 아니라 a를 고치라고', ['a.ts'])), 'unresolved');
  assert.equal(
    state(turn('x', ['a.ts'], { endedFailed: true }), turn('음', ['a.ts'])),
    'unresolved',
  );
  assert.equal(state(a, turn('그다음 b도', ['b.ts'])), 'continued');
  assert.equal(state(a, turn('다른 거 하자', ['c.ts'])), 'moved');
  assert.equal(
    state(turn('x', ['a.ts'], { endedFailed: true }), turn('딴 일', ['c.ts'])),
    'unresolved',
  );
  assert.equal(state(a, null), 'open');
  assert.equal(TurnState.of(a, turn('b', ['b.ts', 'c.ts', 'd.ts'])).overlap, 0.5);
});

test('판정의 겹침: 대상이 없으면 질문 낱말로', () => {
  assert.ok(TurnState.overlap(turn('러너 오류 고쳐', []), turn('러너 오류 그대로네', [])) > 0.6);
  assert.equal(
    TurnState.of(turn('러너 오류 고쳐', []), turn('러너 오류 그대로네', [])).state,
    'unresolved',
  );
});
