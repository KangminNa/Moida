import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { MaskHook } from './index';
import { SecretScrubber } from './secret-scrubber';

const hook = new MaskHook(new SecretScrubber('k'));
const LINE = 'DB_PASSWORD=hunter22hunter';
const after = (tool_name: string, tool_response: unknown) =>
  hook.answer({ hook_event_name: 'PostToolUse', tool_name, tool_response }) as {
    hookSpecificOutput: { updatedToolOutput: unknown };
  } | null;

test('결과의 모양은 그대로 두고 글만 가린다', () => {
  const read = {
    type: 'text',
    file: { filePath: '/a/conf', content: `a=1\n${LINE}`, numLines: 2 },
  };
  const out = after('Read', read)?.hookSpecificOutput.updatedToolOutput as typeof read;
  assert.match(out.file.content, /^a=1\nDB_PASSWORD=\[비밀 \w{4}\]$/);
  assert.deepEqual({ ...out.file, content: '' }, { ...read.file, content: '' });
  const mcp = after('mcp__x__get', [{ type: 'text', text: LINE }]);
  assert.match(JSON.stringify(mcp), /"text":"DB_PASSWORD=\[비밀 \w{4}\]"/);
});

test('바꿀 것이 없거나 그림 · 파일 표면 손대지 않는다', () => {
  assert.equal(after('Bash', { stdout: 'ok', stderr: '' }), null);
  assert.equal(after('Read', { type: 'image', file: { base64: LINE } }), null);
  assert.equal(after('mcp__moida__begin_upload', [{ type: 'text', text: LINE }]), null);
});

test('가리다 실패하면 원래 글을 보이지 않는다', () => {
  const broken = new MaskHook({
    scrub: () => {
      throw new Error('x');
    },
  });
  const out = JSON.stringify(
    broken.answer({
      hook_event_name: 'PostToolUse',
      tool_name: 'Bash',
      tool_response: { stdout: LINE },
    }),
  );
  assert.ok(!out.includes('hunter22'));
  assert.match(out, /가리지 못해/);
});

test('이름표가 든 글을 쓰는 것은 막는다', () => {
  const before = (tool_input: object) =>
    JSON.stringify(hook.answer({ hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input }));
  assert.match(before({ content: 'DB_PASSWORD=[비밀 3f2a]' }), /"permissionDecision":"deny"/);
  assert.equal(before({ content: 'a=2' }), 'null');
});

test('스크립트: 표준 입력으로 받아 답한다', () => {
  const run = (input: object) =>
    spawnSync(
      process.execPath,
      ['-r', require.resolve('@swc-node/register'), MaskHook.script, 'k'],
      { input: JSON.stringify(input), encoding: 'utf8' },
    );
  const response = { hook_event_name: 'PostToolUse', tool_name: 'Bash' };
  const hit = run({ ...response, tool_response: { stdout: LINE } });
  assert.match(hit.stdout, /DB_PASSWORD=\[비밀 \w{4}\]/, hit.stderr);
  assert.equal(run({ ...response, tool_response: { stdout: 'ok' } }).stdout, '');
});
