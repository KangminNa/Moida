import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ClaudeReader } from './claude-reader';

// 표본은 실제 파일(Claude Code 2.1.x)의 모양을 따라 손으로 만든 줄이다. 내용은 지어낸 것
const base = { sessionId: 's1', cwd: '/w/app', gitBranch: 'main', version: '2.1.300' };
const user = (uuid: string, content: unknown, extra: object = {}) => ({
  ...base,
  type: 'user',
  uuid,
  timestamp: `2026-12-16T00:00:${uuid.padStart(2, '0')}Z`,
  message: { role: 'user', content },
  ...extra,
});
const assistant = (uuid: string, content: unknown, extra: object = {}) => ({
  ...base,
  type: 'assistant',
  uuid,
  timestamp: `2026-12-16T00:00:${uuid.padStart(2, '0')}Z`,
  message: { role: 'assistant', model: 'claude-x', id: `m${uuid}`, content },
  ...extra,
});

const read = (records: unknown[]) => {
  const reader = new ClaudeReader();
  for (const r of records) reader.feed(r);
  return { reader, lines: reader.finish() };
};

test('사람 말 · 어시스턴트 말 · 도구 한 줄', () => {
  const { reader, lines } = read([
    user('1', '로그인 고쳐줘<system-reminder>끼워 넣은 글</system-reminder>'),
    assistant('2', [
      { type: 'thinking', thinking: '', signature: 'x' },
      { type: 'text', text: '보고 고칠게요' },
      { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'git status' } },
    ]),
    user('3', [{ type: 'tool_result', tool_use_id: 't1', content: 'On branch main' }]),
  ]);
  assert.deepEqual(
    lines.map((l) => [l.role, l.text]),
    [
      ['user', '로그인 고쳐줘'],
      ['assistant', '보고 고칠게요'],
      ['tool', 'Bash git status → On branch main'],
    ],
  );
  assert.equal(lines[2]?.ref, 'tool:t1');
  const meta = reader.session;
  assert.equal(meta.sourceId, 's1');
  assert.equal(meta.branch, 'main');
  assert.equal(meta.title, '로그인 고쳐줘');
  assert.equal(meta.model, 'claude-x');
});

test('이어 하기로 다시 붙은 줄은 처음 것만, 하위 에이전트 줄은 건너뛴다', () => {
  const first = user('1', '처음 말');
  const { reader, lines } = read([first, first, user('2', '옆 일', { isSidechain: true })]);
  assert.equal(lines.length, 1);
  assert.equal(reader.counts.duplicates, 1);
  assert.equal(reader.counts.skipped, 1);
});

test('하위 에이전트 파일은 모든 줄이 isSidechain이어도 읽고, 부모 세션을 가리킨다', () => {
  const sub = { isSidechain: true, agentId: 'a033' };
  const { reader, lines } = read([
    user('1', '이 저장소를 분석해', sub),
    assistant('2', [{ type: 'text', text: '분석했어요' }], sub),
  ]);
  assert.deepEqual(
    lines.map((l) => l.text),
    ['이 저장소를 분석해', '분석했어요'],
  );
  assert.equal(reader.session.sourceId, 'agent-a033');
  assert.deepEqual(reader.session.parent, { sourceId: 's1', kind: 'subagent' });
});

test('실패 · 거부 · 바꾼 파일은 신호 줄', () => {
  const { lines } = read([
    assistant('1', [
      { type: 'tool_use', id: 'a', name: 'Bash', input: { command: 'npm test' } },
      { type: 'tool_use', id: 'b', name: 'Bash', input: { command: 'rm -rf x' } },
      { type: 'tool_use', id: 'c', name: 'Edit', input: { file_path: 'src/a.ts' } },
    ]),
    user('2', [
      { type: 'tool_result', tool_use_id: 'a', is_error: true, content: 'Exit code 1\n자세히' },
    ]),
    user('3', [{ type: 'tool_result', tool_use_id: 'b', is_error: true, content: '막힘' }], {
      permissionDecision: { decision: 'reject', source: 'config' },
      toolDenialKind: 'automode-blocked',
    }),
    user('4', [{ type: 'tool_result', tool_use_id: 'c', content: '고쳤어요' }], {
      toolUseResult: { filePath: 'src/a.ts', structuredPatch: [] },
    }),
  ]);
  const signals = lines.filter((l) => l.role === 'signal').map((l) => [l.kind, l.text, l.tool]);
  assert.deepEqual(signals, [
    ['tool_error', 'Bash 실패: Exit code 1', 'Bash'],
    ['denied', 'Bash 막힘: automode-blocked', 'Bash'],
    ['files_changed', 'Edit src/a.ts', 'Edit'],
  ]);
});

test('compact 요약은 summary 줄, 경계는 신호, 앞 안내문과 뒤 지시문은 뗀다', () => {
  const { lines } = read([
    {
      ...base,
      type: 'system',
      subtype: 'compact_boundary',
      uuid: '1',
      compactMetadata: { trigger: 'auto', preTokens: 367731, postTokens: 18548 },
    },
    user(
      '2',
      'This session is being continued from a previous conversation.\n\nSummary:\n1. 할 일\n\nPlease continue the conversation from where we left it off.',
      { isCompactSummary: true, isVisibleInTranscriptOnly: true },
    ),
  ]);
  assert.deepEqual(
    lines.map((l) => [l.role, l.kind, l.text]),
    [
      ['signal', 'compact', 'compact (auto) 367731→18548 토큰'],
      ['summary', null, '1. 할 일'],
    ],
  );
});

test('훅 · 멈춤 · API 오류 · 숨은 줄', () => {
  const { lines, reader } = read([
    user('1', [{ type: 'text', text: '훅이 한 말' }], { isMeta: true, hookText: true }),
    user('2', [{ type: 'text', text: '스킬 본문' }], { isMeta: true }),
    user('3', [{ type: 'text', text: '[Request interrupted by user for tool use]' }]),
    user('4', [{ type: 'text', text: '[Request interrupted by user] 이렇게 쓰면 사람 말' }]),
    assistant('5', [{ type: 'text', text: 'API Error: 529 overloaded' }], {
      message: {
        model: '<synthetic>',
        content: [{ type: 'text', text: 'API Error: 529 overloaded' }],
      },
    }),
    {
      ...base,
      type: 'system',
      subtype: 'stop_hook_summary',
      uuid: '6',
      hookErrors: [],
      preventedContinuation: true,
      stopReason: '테스트가 깨졌어요',
    },
    { ...base, type: 'system', subtype: 'stop_hook_summary', uuid: '7', hookErrors: [] },
  ]);
  assert.deepEqual(
    lines.map((l) => [l.role, l.kind, l.text]),
    [
      ['signal', 'hook_note', '훅이 한 말'],
      ['signal', 'interrupted', '도구 쓰는 중 사람이 멈춤'],
      ['user', null, '[Request interrupted by user] 이렇게 쓰면 사람 말'],
      ['signal', 'api_error', 'API Error: 529 overloaded'],
      ['signal', 'hook_block', 'Stop 훅이 막음: 테스트가 깨졌어요'],
    ],
  );
  assert.equal(reader.counts.skipped, 2);
});

test('모르는 종류는 세고, 아는 상태 줄은 버린다. 제목은 사람이 정한 것이 먼저', () => {
  const { reader } = read([
    user('1', '첫 말'),
    { type: 'ai-title', aiTitle: 'AI가 붙인 제목' },
    { type: 'custom-title', customTitle: '내가 붙인 제목' },
    { type: 'ai-title', aiTitle: '나중 AI 제목' },
    { type: 'file-history-snapshot' },
    { type: 'brand-new-thing' },
    { type: 'brand-new-thing' },
  ]);
  assert.deepEqual(reader.counts.unknown, { 'brand-new-thing': 2 });
  assert.equal(reader.session.title, '내가 붙인 제목');
});

test('깨진 줄은 그 줄만 건너뛴다', () => {
  const reader = new ClaudeReader();
  reader.feedText('{"type":"user"');
  reader.feedText('');
  reader.feedText(JSON.stringify(user('1', '살아 있는 줄')));
  assert.equal(reader.counts.broken, 1);
  assert.equal(reader.finish().length, 1);
});

test('조각으로 나눠 읽어도 결과를 기다리는 도구 호출을 이어 받는다', () => {
  const one = new ClaudeReader();
  one.feed(
    assistant('1', [{ type: 'tool_use', id: 't', name: 'Read', input: { file_path: 'a.ts' } }]),
  );
  assert.deepEqual(one.take(), []);
  const state = JSON.parse(JSON.stringify(one.state()));
  const two = new ClaudeReader().resume(state);
  two.feed(user('2', [{ type: 'tool_result', tool_use_id: 't', content: '내용' }]));
  assert.deepEqual(
    two.finish().map((l) => l.text),
    ['Read a.ts → 내용'],
  );
});

test('결과 없이 끝난 도구 호출도 파일 끝에서 줄이 된다. 긴 결과는 자른다', () => {
  const { lines } = read([
    assistant('1', [
      { type: 'tool_use', id: 'x', name: 'Bash', input: { command: 'sleep 100' } },
      { type: 'tool_use', id: 'y', name: 'Bash', input: { command: 'cat big' } },
    ]),
    user('2', [{ type: 'tool_result', tool_use_id: 'y', content: 'a'.repeat(1000) }]),
  ]);
  assert.equal(lines.length, 2);
  assert.equal(lines[0]?.cut, true);
  assert.match(lines[0]?.text ?? '', /자 줄임/);
  assert.equal(lines[1]?.text, 'Bash sleep 100');
});

test('하위 에이전트(포크)의 틀 글은 떼고 지시만 말과 제목으로', () => {
  const { reader, lines } = read([
    user('1', [
      {
        type: 'text',
        text: '<fork-boilerplate>\nYou are a worker fork.\n</fork-boilerplate>\n\nYour directive: 웹 몫만 고쳐라',
      },
    ]),
  ]);
  assert.deepEqual(
    lines.map((l) => l.text),
    ['웹 몫만 고쳐라'],
  );
  assert.equal(reader.session.title, '웹 몫만 고쳐라');
});

test('앱이 첫 질문에 붙인 지난 세션(훅의 additionalContext, F1)은 다시 모으지 않는다', () => {
  const content = ['# Moida가 붙인 지난 세션\n- 소식지 그만두자'];
  const { lines } = read([
    user('1', [{ type: 'text', text: '소식지 지금도 해?' }]),
    {
      ...base,
      type: 'attachment',
      uuid: '2',
      attachment: { type: 'hook_additional_context', content, hookEvent: 'UserPromptSubmit' },
    },
    user('3', `<system-reminder>\n${content[0]}\n</system-reminder>`, { isMeta: true }),
    assistant('4', [{ type: 'text', text: '그만뒀어요' }]),
  ]);
  assert.deepEqual(
    lines.map((l) => l.text),
    ['소식지 지금도 해?', '그만뒀어요'],
  );
});

test('일하는 중에 보낸 말(queued_command)도 사람 말로 읽는다. 알림은 아니다', () => {
  const queued = (uuid: string, more: Record<string, unknown>) => ({
    ...base,
    type: 'attachment',
    uuid,
    attachment: { type: 'queued_command', commandMode: 'prompt', ...more },
  });
  const { lines } = read([
    user('1', [{ type: 'text', text: '환불을 고쳐줘' }]),
    queued('2', { prompt: '기록에 이유도 남겨줘' }),
    queued('3', { prompt: [{ type: 'text', text: '테스트도' }] }),
    queued('4', { prompt: '명령이 끝났어요', commandMode: 'task-notification' }),
    assistant('5', [{ type: 'text', text: '고쳤어요' }]),
  ]);
  assert.deepEqual(
    lines.map((l) => [l.role, l.text]),
    [
      ['user', '환불을 고쳐줘'],
      ['user', '기록에 이유도 남겨줘'],
      ['user', '테스트도'],
      ['assistant', '고쳤어요'],
    ],
  );
});

test('지난 세션 찾기 도구(F2)가 돌려준 옛 글은 다시 모으지 않는다', () => {
  const { lines } = read([
    user('1', [{ type: 'text', text: '지난번 소식지 어떻게 했지' }]),
    assistant('2', [
      {
        type: 'tool_use',
        id: 'p',
        name: 'mcp__moida-past__past_read',
        input: { request: '소식지', turns: [{ session_id: 's', n: 1 }] },
      },
    ]),
    user('3', [
      {
        type: 'tool_result',
        tool_use_id: 'p',
        content: [{ type: 'text', text: '옛 글: 그만두자' }],
      },
    ]),
    assistant('4', [{ type: 'text', text: '그만두기로 했어요' }]),
  ]);
  assert.equal(JSON.stringify(lines).includes('옛 글'), false);
  assert.ok(lines.some((l) => l.text === '그만두기로 했어요'));
});

test('화면에서 읽은 대화 글은 줄에 싣지 않고 앱 · 상대만 남긴다 (V4)', () => {
  const line = (name: string, result: unknown) =>
    read([
      assistant('1', [
        { type: 'tool_use', id: 't1', name, input: { goal: '민준과의 대화를 읽는다', app: 'x' } },
      ]),
      user('2', [
        {
          type: 'tool_result',
          tool_use_id: 't1',
          content: [
            { type: 'text', text: typeof result === 'string' ? result : JSON.stringify(result) },
            { type: 'image', source: {} },
          ],
        },
      ]),
    ]).lines[0]?.text;
  const run = {
    app: 'kakaotalk',
    with: '김민준]',
    read: '김민준: 비밀 이야기',
    done: true,
    turns: 2,
  };
  const view = { id: 's', status: 'done', result: { outputs: [run] } };
  const head = 'mcp__pc__pc_do 민준과의 대화를 읽는다';
  assert.equal(line('mcp__pc__pc_do', view), `${head} → [앱 kakaotalk · 상대 김민준] 끝남`);
  assert.equal(
    line('mcp__moida__hub_status', {
      result: { outputs: [{ ...run, with: '', done: false, stuck: '여럿 · 김민준\n박민준' }] },
    }),
    'mcp__moida__hub_status 민준과의 대화를 읽는다 → [앱 kakaotalk] 못 끝냄: 여럿 김민준 박민준',
  );
  assert.equal(
    line('mcp__pc__pc_do', `${JSON.stringify(view)}잘림`),
    head,
    '못 읽으면 통째로 뺀다',
  );
  // 답장 지켜보기 (V5b): 상대의 말이 든 결과는 앱 · 상대 · 모습만
  const watch = {
    app: 'kakaotalk',
    with: '김민준',
    state: 'heard',
    lines: [{ who: 'them', text: '비밀 이야기' }],
  };
  const goal = '민준과의 대화를 읽는다';
  assert.equal(
    line('mcp__pc__pc_watch_read', watch),
    `mcp__pc__pc_watch_read ${goal} → [앱 kakaotalk · 상대 김민준] heard`,
  );
  assert.equal(line('mcp__pc__pc_watch', '{"lines":[잘림'), `mcp__pc__pc_watch ${goal}`);
  assert.equal(
    line('mcp__pc__pc_answer', { code: 'new_message' }),
    `mcp__pc__pc_answer ${goal} → new_message`,
  );
  assert.match(String(line('mcp__pc__pc_look', { note: '화면' })), /화면/);
  assert.match(String(line('Other', view)), /비밀/, '다른 도구는 그대로');
});

test('갈라 연 세션은 원본에서 옮겨 적은 앞부분을 빼고 제 대화부터 읽는다', () => {
  const start = (at: string) => ({ type: 'queue-operation', operation: 'enqueue', timestamp: at });
  const copied = [
    { type: 'mode', mode: 'default' },
    start('2026-12-16T00:00:10Z'),
    user('1', '터미널에서 한 말'),
    assistant('2', [{ type: 'text', text: '터미널의 답' }]),
  ];
  const own = [
    user('11', '이어서 한 말'),
    assistant('12', [{ type: 'text', text: '이어서 한 답' }]),
    // 도는 도중에 온 말의 줄은 시작이 아니다
    start('2026-12-16T00:00:40Z'),
    user('13', '도중에 한 말'),
  ];
  const all = read([...copied, ...own]);
  const texts = ['이어서 한 말', '이어서 한 답', '도중에 한 말'];
  assert.deepEqual(
    all.lines.map((l) => l.text),
    texts,
  );
  assert.equal(all.reader.counts.duplicates, 2);
  assert.equal(all.reader.session.startedAt, '2026-12-16T00:00:10Z');

  // 옮긴 줄 사이에서 나눠 읽어도 같다
  const one = new ClaudeReader();
  for (const r of copied.slice(0, 3)) one.feed(r);
  const two = new ClaudeReader().resume(JSON.parse(JSON.stringify(one.state())));
  for (const r of [...copied.slice(3), ...own]) two.feed(r);
  assert.deepEqual(
    two.finish().map((l) => l.text),
    texts,
  );

  const plain = read([start('2026-12-16T00:00:01Z'), user('1', '새 세션'), user('2', '다음')]);
  assert.equal(plain.lines.length, 2, '새로 연 세션은 그대로');
});
