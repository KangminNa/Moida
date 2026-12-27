import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RuleLines } from './rule-lines';

test('서버의 규칙을 틀에 넣어 준다. 없거나 거절이면 빈 글', async () => {
  const calls: object[] = [];
  const server = (rules: unknown) => ({
    call: async (tool: string, args: object) => {
      calls.push({ tool, args });
      return { value: { rules } };
    },
  });
  const text = await RuleLines.ask(
    server([{ rule: '답은 $& 짧게' }, { rule: '표로' }, {}]),
    'github.com/a/b',
    '/srv/b',
  );
  assert.match(text, /^# 사용자가 되풀이해 말한 것\n/);
  assert.match(text, /- 답은 \$& 짧게\n- 표로$/);
  assert.deepEqual(calls, [
    { tool: 'session_rules', args: { repo: 'github.com/a/b', cwd: '/srv/b' } },
  ]);
  assert.equal(await RuleLines.ask(server([]), null, null), '');
  const refused = { call: async () => ({ refused: { code: 'x', message: '없는 도구' } }) };
  assert.equal(await RuleLines.ask(refused, null, null), '');
});
