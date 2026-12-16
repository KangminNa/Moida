import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type ParsedLine, SessionParsePolicy } from './session-parse.policy';

// 원본 조각 → 정리본 줄 (S1b): 어디서 끊어 보내든 한 번에 읽은 것과 같아야 한다 (줄 중간에서 끊겨도)
const base = { sessionId: 's1', cwd: '/w/app', gitBranch: 'main', version: '2.1.300' };
const records = [
  {
    ...base,
    type: 'user',
    uuid: 'u1',
    timestamp: '2026-12-16T00:00:01Z',
    message: { role: 'user', content: '로그인 고쳐줘' },
  },
  {
    ...base,
    type: 'assistant',
    uuid: 'a1',
    timestamp: '2026-12-16T00:00:02Z',
    message: {
      role: 'assistant',
      model: 'claude-x',
      id: 'm1',
      content: [
        { type: 'text', text: '보고 고칠게요' },
        { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'git status' } },
      ],
    },
  },
  {
    ...base,
    type: 'user',
    uuid: 'u2',
    timestamp: '2026-12-16T00:00:03Z',
    message: {
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: 't1', content: 'On branch main' }],
    },
  },
  { ...base, type: 'mystery', uuid: 'x1' },
];
const file = Buffer.from(`${records.map((r) => JSON.stringify(r)).join('\n')}\nnot json\n`);

function readIn(cuts: readonly number[]): { lines: ParsedLine[]; unknown: Record<string, number> } {
  let state = SessionParsePolicy.EMPTY;
  const lines: ParsedLine[] = [];
  const unknown: Record<string, number> = {};
  let from = 0;
  for (const to of [...cuts, file.length]) {
    const parsed = SessionParsePolicy.read(
      'claude_code',
      SessionParsePolicy.stateOf(JSON.parse(JSON.stringify(state))),
      file.subarray(from, to),
    );
    lines.push(...parsed.lines);
    for (const [k, n] of Object.entries(parsed.unknown)) unknown[k] = (unknown[k] ?? 0) + n;
    state = parsed.state;
    from = to;
  }
  return { lines, unknown };
}

test('한 번에 읽기: 말 · 도구 줄 · 모르는 종류 · 깨진 줄', () => {
  const { lines, unknown } = readIn([]);
  assert.deepEqual(
    lines.map((l) => [l.role, l.kind, l.text]),
    [
      ['user', 'say', '로그인 고쳐줘'],
      ['assistant', 'say', '보고 고칠게요'],
      ['tool', 'tool', 'Bash git status → On branch main'],
    ],
  );
  assert.equal(unknown.broken, 1);
  assert.equal(unknown.mystery, 1);
});

test('어디서 끊어도 같은 줄 (줄 중간 · 바이트 하나씩 포함)', () => {
  const whole = readIn([]);
  for (const cuts of [
    [10],
    [file.indexOf(10) + 1],
    [37, 200, 401],
    Array.from({ length: 40 }, (_, i) => (i + 1) * 13),
  ]) {
    const split = readIn(cuts.filter((c) => c < file.length));
    assert.deepEqual(split.lines, whole.lines, `cuts ${cuts.join(',')}`);
    assert.deepEqual(split.unknown, whole.unknown);
  }
});

test('이미 넣은 자리는 다시 넣지 않는다', () => {
  const { lines } = readIn([]);
  const fresh = SessionParsePolicy.fresh(
    [...lines, ...lines],
    new Set([lines[0]?.source_ref ?? '']),
  );
  assert.deepEqual(
    fresh.map((l) => l.source_ref),
    lines.slice(1).map((l) => l.source_ref),
  );
});
