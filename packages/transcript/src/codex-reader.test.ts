import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CodexReader } from './codex-reader';

// 표본은 openai/codex의 RolloutLine · ResponseItem · EventMsg 모양을 따라 손으로 만든 줄이다
let n = 0;
const line = (type: string, payload: object, ordinal?: number) => ({
  timestamp: `2026-12-16T00:00:${String(n++ % 60).padStart(2, '0')}Z`,
  ...(ordinal === undefined ? {} : { ordinal }),
  type,
  payload,
});
const meta = (extra: object = {}) =>
  line('session_meta', {
    id: 'thread-1',
    cwd: '/w/app',
    cli_version: '0.150.0',
    git: { branch: 'main' },
    ...extra,
  });
const said = (role: string, text: string) =>
  line('response_item', {
    type: 'message',
    role,
    content: [{ type: role === 'user' ? 'input_text' : 'output_text', text }],
  });

const read = (records: unknown[]) => {
  const reader = new CodexReader();
  for (const r of records) reader.feed(r);
  return { reader, lines: reader.finish() };
};

test('event_msg가 기준이고 같은 회차의 response_item 말은 겹치지 않는다', () => {
  const { reader, lines } = read([
    meta(),
    line('turn_context', { cwd: '/w/app', model: 'gpt-x' }),
    line('event_msg', { type: 'task_started' }),
    said('developer', '지시문'),
    said('user', '<environment_context>\n  <cwd>/w/app</cwd>\n</environment_context>'),
    said('user', '테스트 고쳐줘'),
    line('event_msg', { type: 'user_message', message: '테스트 고쳐줘' }),
    line('response_item', {
      type: 'function_call',
      name: 'shell',
      arguments: JSON.stringify({ command: ['npm', 'test'] }),
      call_id: 'c1',
    }),
    line('response_item', {
      type: 'function_call_output',
      call_id: 'c1',
      output: JSON.stringify({ output: '1 failing', metadata: { exit_code: 1 } }),
    }),
    said('assistant', '고쳤어요'),
    line('event_msg', { type: 'agent_message', message: '고쳤어요' }),
    line('event_msg', { type: 'token_count', info: {} }),
    line('event_msg', { type: 'task_complete' }),
  ]);
  assert.deepEqual(
    lines.map((l) => [l.role, l.kind, l.text]),
    [
      ['user', null, '테스트 고쳐줘'],
      ['tool', null, 'shell npm test → 1 failing'],
      ['signal', 'tool_error', 'shell 실패: 1 failing'],
      ['assistant', null, '고쳤어요'],
    ],
  );
  const s = reader.session;
  assert.deepEqual(
    [s.sourceId, s.cwd, s.branch, s.cliVersion, s.model],
    ['thread-1', '/w/app', 'main', '0.150.0', 'gpt-x'],
  );
  assert.equal(s.title, '테스트 고쳐줘');
});

test('event_msg가 없는 옛 파일은 response_item의 말을 쓴다', () => {
  const { lines } = read([meta(), said('user', '안녕'), said('assistant', '네')]);
  assert.deepEqual(
    lines.map((l) => [l.role, l.text]),
    [
      ['user', '안녕'],
      ['assistant', '네'],
    ],
  );
});

test('compact · 멈춤 · 모르는 종류', () => {
  const { lines, reader } = read([
    meta(),
    line('event_msg', { type: 'task_started' }),
    line('event_msg', { type: 'user_message', message: '긴 일' }),
    line('compacted', { message: '지금까지: A를 고쳤다', replacement_history: [] }),
    line('event_msg', { type: 'context_compacted' }),
    line('event_msg', { type: 'turn_aborted', reason: 'interrupted' }),
    line('event_msg', { type: 'new_event_kind' }),
    line('response_item', { type: 'reasoning', encrypted_content: 'x' }),
    line('response_item', { type: 'new_item_kind' }),
    line('brand_new_line', {}),
  ]);
  assert.deepEqual(
    lines.map((l) => [l.role, l.kind, l.text]),
    [
      ['user', null, '긴 일'],
      ['summary', null, '지금까지: A를 고쳤다'],
      ['signal', 'compact', 'compact'],
      ['signal', 'interrupted', '회차가 멈춤'],
    ],
  );
  assert.deepEqual(reader.counts.unknown, {
    'event_msg.new_event_kind': 1,
    'response_item.new_item_kind': 1,
    brand_new_line: 1,
  });
});

test('fork한 세션은 부모에게서 복사한 앞부분을 건너뛴다', () => {
  const { lines, reader } = read([
    line(
      'session_meta',
      { id: 'child', forked_from_id: 'parent', forked_from_ordinal_exclusive: 3 },
      0,
    ),
    said('user', '부모가 한 말'),
    { ...said('user', '부모가 한 말 2'), ordinal: 2 },
    { ...said('user', '내 말'), ordinal: 3 },
  ]);
  assert.deepEqual(reader.session.parent, { sourceId: 'parent', kind: 'fork' });
  assert.deepEqual(
    lines.map((l) => l.text),
    ['부모가 한 말', '내 말'],
  );
});

test('하위 에이전트는 부모를 가리킨다. 첫 session_meta만 본다', () => {
  const { reader } = read([
    meta({ id: 'sub', source: { subagent: { thread_spawn: { parent_thread_id: 'root' } } } }),
    meta({ id: 'root' }),
  ]);
  assert.equal(reader.session.sourceId, 'sub');
  assert.deepEqual(reader.session.parent, { sourceId: 'root', kind: 'subagent' });
});

test('회차 가운데서 끊어 읽어도 이어 받는다', () => {
  const one = new CodexReader();
  for (const r of [
    meta(),
    line('event_msg', { type: 'task_started' }),
    said('user', '반쪽'),
    line('event_msg', { type: 'user_message', message: '반쪽' }),
    line('response_item', {
      type: 'custom_tool_call',
      name: 'apply_patch',
      input: '*** Begin',
      call_id: 'p',
    }),
  ])
    one.feed(r);
  assert.deepEqual(one.take(), []);
  const two = new CodexReader().resume(JSON.parse(JSON.stringify(one.state())));
  for (const r of [
    line('response_item', { type: 'custom_tool_call_output', call_id: 'p', output: 'Done' }),
    line('event_msg', { type: 'task_complete' }),
  ])
    two.feed(r);
  assert.deepEqual(
    two.finish().map((l) => l.text),
    ['반쪽', 'apply_patch *** Begin → Done'],
  );
});

test('apply_patch: 패치의 파일이 대상이 되고, 성공하면 파일마다 files_changed', () => {
  const reader = new CodexReader();
  const patch =
    '*** Begin Patch\n*** Update File: src/a.ts\n@@\n-a\n+b\n*** Add File: docs/b.md\n+x\n*** End Patch';
  for (const r of [
    meta(),
    line('event_msg', { type: 'task_started' }),
    line('response_item', {
      type: 'custom_tool_call',
      name: 'apply_patch',
      input: patch,
      call_id: 'p',
    }),
    line('response_item', { type: 'custom_tool_call_output', call_id: 'p', output: 'Done' }),
    line('event_msg', { type: 'task_complete' }),
  ])
    reader.feed(r);
  assert.deepEqual(
    reader.finish().map((l) => [l.role, l.kind, l.text]),
    [
      ['tool', null, 'apply_patch src/a.ts docs/b.md → Done'],
      ['signal', 'files_changed', 'apply_patch src/a.ts'],
      ['signal', 'files_changed', 'apply_patch docs/b.md'],
    ],
  );
});

test('앱이 첫 질문에 붙인 지난 세션(훅의 additionalContext, F1)은 다시 모으지 않는다', () => {
  const { lines } = read([
    meta(),
    line('event_msg', { type: 'task_started' }),
    said('user', '소식지 지금도 해?'),
    line('event_msg', { type: 'user_message', message: '소식지 지금도 해?' }),
    said('developer', '# Moida가 붙인 지난 세션\n- 소식지 그만두자'),
    said('assistant', '그만뒀어요'),
    line('event_msg', { type: 'agent_message', message: '그만뒀어요' }),
  ]);
  assert.deepEqual(
    lines.map((l) => l.text),
    ['소식지 지금도 해?', '그만뒀어요'],
  );
});

test('지난 세션 찾기 도구(F2)가 돌려준 옛 글은 다시 모으지 않는다', () => {
  const { lines } = read([
    meta(),
    line('event_msg', { type: 'task_started' }),
    line('event_msg', { type: 'user_message', message: '지난번 소식지 어떻게 했지' }),
    line('response_item', {
      type: 'function_call',
      name: 'past_read',
      namespace: 'mcp__moida-past',
      arguments: JSON.stringify({ request: '소식지' }),
      call_id: 'p',
    }),
    line('response_item', {
      type: 'function_call_output',
      call_id: 'p',
      output: '옛 글: 그만두자',
    }),
    line('event_msg', { type: 'agent_message', message: '그만두기로 했어요' }),
  ]);
  assert.equal(JSON.stringify(lines).includes('옛 글'), false);
  assert.ok(lines.some((l) => l.text === '그만두기로 했어요'));
});
