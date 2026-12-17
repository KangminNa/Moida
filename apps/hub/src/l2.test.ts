import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ClaudeL2, readAnswer } from './l2';

test('답 글에서 JSON 명령만 읽고, 모양이 틀리면 stuck', () => {
  assert.deepEqual(
    readAnswer(
      '```json\n{"steps":[{"hand":"browser","verb":"click","args":{"ref":"#3"}}],"done":false,"stuck":null}\n```',
    ),
    {
      steps: [{ hand: 'browser', verb: 'click', args: { ref: '#3' } }],
      done: false,
      stuck: null,
    },
  );
  assert.equal(readAnswer('{"steps":[],"done":true}').done, true);
  assert.equal(readAnswer('잘 모르겠어요').stuck, 'L2의 답을 읽지 못했어요');
  assert.equal(readAnswer('{"steps":[{"verb":1}]}').stuck, 'L2의 명령 모양이 틀렸어요');
  const many = { steps: Array.from({ length: 9 }, () => ({ hand: 'shell', verb: 'run' })) };
  assert.equal(readAnswer(JSON.stringify(many)).steps.length, ClaudeL2.STEPS_MAX);
});

test('늘 떠 있는 CLI 하나에 턴마다 한 줄을 보내고 result를 읽는다', async () => {
  // 가짜 claude: 받은 줄마다 stream-json의 assistant · result 줄로 답한다 (task를 그대로 되돌려 준다)
  const dir = mkdtempSync(join(tmpdir(), 'hub-l2-'));
  const fake = join(dir, 'claude');
  writeFileSync(
    fake,
    `#!${process.execPath}
const rl = require('node:readline').createInterface({ input: process.stdin });
const args = process.argv.slice(2);
if (!args.includes('--input-format') || args[args.indexOf('--tools') + 1] !== '') process.exit(3);
rl.on('line', (line) => {
  const ask = JSON.parse(JSON.parse(line).message.content);
  process.stdout.write(JSON.stringify({ type: 'assistant' }) + '\\n');
  const answer = { steps: [{ hand: 'browser', verb: 'click', args: { ref: ask.task } }], done: true, stuck: null };
  process.stdout.write(JSON.stringify({ type: 'result', result: JSON.stringify(answer) }) + '\\n');
});
`,
  );
  chmodSync(fake, 0o755);
  const states: boolean[] = [];
  const l2 = new ClaudeL2('haiku', fake, (ready) => states.push(ready));
  l2.start();
  assert.equal(l2.ready, true);
  const ask = (task: string) =>
    l2.next({ goal: 'g', task, screen: '', verbs: [], tried: [] }, new AbortController().signal);
  const [a, b] = await Promise.all([ask('#1'), ask('#2')]);
  assert.equal(a.steps[0]?.args?.ref, '#1');
  assert.equal(b.steps[0]?.args?.ref, '#2');
  l2.stop();
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(l2.ready, false);
  assert.deepEqual(states, [true, false]);
  assert.equal((await ask('#3')).stuck, 'L2가 꺼져 있어요');
});
