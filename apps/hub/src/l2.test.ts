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

test('멈춘 물음의 답은 버리고, 다음 물음은 자기 답을 받는다', async () => {
  // 테스트용 claude: 100ms씩 걸려 받은 차례대로 답한다
  const dir = mkdtempSync(join(tmpdir(), 'hub-l2-'));
  const fake = join(dir, 'claude');
  writeFileSync(
    fake,
    `#!${process.execPath}
let last = Promise.resolve();
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const { task } = JSON.parse(JSON.parse(line).message.content);
  last = last.then(() => new Promise((r) => setTimeout(r, 100))).then(() => {
    process.stdout.write(JSON.stringify({ type: 'result', result: JSON.stringify({ stuck: task }) }) + '\\n');
  });
});
`,
  );
  chmodSync(fake, 0o755);
  const l2 = new ClaudeL2('haiku', fake);
  l2.start();
  const ask = (task: string, signal = new AbortController().signal) =>
    l2.next({ goal: 'g', task, screen: '', verbs: [], tried: [] }, signal);
  await ask('#0');
  const stop = new AbortController();
  const first = ask('#1', stop.signal);
  const waiting = ask('#2', stop.signal);
  await new Promise((r) => setTimeout(r, 30));
  const at = Date.now();
  stop.abort();
  assert.equal((await first).stuck, 'L2가 답하지 못했어요');
  assert.equal((await waiting).stuck, 'L2가 답하지 못했어요');
  assert.ok(Date.now() - at < 50, '멈추면 바로 돌아온다');
  assert.equal((await ask('#3')).stuck, '#3');
  assert.equal((await ask('#4')).stuck, '#4');
  l2.stop();
});
