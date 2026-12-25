import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { AiMask } from './ai-mask';
import { ClaudeCli } from './claude-cli';

test('지시문과 도구 결과에서 같은 비밀값은 같은 이름표로 가린다', () => {
  const line = 'DB_PASSWORD=hunter22hunter';
  const hidden = AiMask.hide(line);
  assert.match(hidden, /^DB_PASSWORD=\[비밀 \w{4}\]$/);

  const { hooks } = JSON.parse(ClaudeCli.settings(undefined));
  assert.equal(hooks.PostToolUse[0].matcher, '*');
  const [hook] = hooks.PostToolUse[0].hooks;
  const run = spawnSync(hook.command, hook.args, {
    input: JSON.stringify({
      hook_event_name: 'PostToolUse',
      tool_name: 'Read',
      tool_response: { file: { content: line } },
    }),
    encoding: 'utf8',
  });
  const out = JSON.parse(run.stdout);
  assert.equal(out.hookSpecificOutput.updatedToolOutput.file.content, hidden);
});
