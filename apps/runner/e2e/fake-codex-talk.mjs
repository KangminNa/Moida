#!/usr/bin/env node
// 테스트용 Codex CLI: `codex app-server`로 말하고 세션 파일을 남긴다 (차례와 모양은 실제 0.164.0 · 0.180.0에서 잰 것).
//   [fake:spy=<파일>]  받은 지시문 · 작업 토큰 · 연 방법(새로 · 이어받음)을 적는다
//   [fake:hang]        새로 연 대화의 차례만 끝나지 않는다 (이어받은 대화는 끝난다)
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

if (process.argv[2] === '--version') {
  process.stdout.write('codex-cli 0.164.0\n');
  process.exit(0);
}
if (process.argv[2] !== 'app-server') process.exit(2);

const home = process.env.CODEX_HOME ?? '';
const day = join(home, 'sessions/2026/12/30');
const say = (line) => process.stdout.write(`${JSON.stringify(line)}\n`);
let file = '';
let thread = '';
let resumed = false;

const keep = (type, payload) => {
  if (file === '') return;
  const line = { timestamp: new Date().toISOString(), type, payload };
  appendFileSync(file, `${JSON.stringify(line)}\n`);
};
const message = (role, type, text) =>
  keep('response_item', { type: 'message', role, content: [{ type, text }] });

const answers = {
  initialize: () => ({}),
  'model/list': () => ({
    data: [{ model: 'gpt-fake', isDefault: true, defaultReasoningEffort: 'low' }],
  }),
  'thread/start': ({ cwd, ephemeral }) => {
    thread = randomUUID();
    if (!ephemeral) {
      mkdirSync(day, { recursive: true });
      file = join(day, `rollout-2026-12-30T09-00-00-${thread}.jsonl`);
      keep('session_meta', { id: thread, cwd, cli_version: '0.164.0' });
    }
    return { thread: { id: thread }, model: 'gpt-fake' };
  },
  'thread/resume': ({ threadId }) => {
    const name = existsSync(day) && readdirSync(day).find((n) => n.endsWith(`-${threadId}.jsonl`));
    if (!name) throw new Error('no rollout found');
    file = join(day, name);
    thread = threadId;
    resumed = true;
    return { thread: { id: thread }, model: 'gpt-fake' };
  },
};

function turn(prompt, uuid) {
  const id = randomUUID();
  const tell = (method, more) => say({ method, params: { threadId: thread, ...more } });
  tell('turn/started', { turn: { id } });
  keep('event_msg', { type: 'task_started' });
  message('user', 'input_text', prompt);
  keep('event_msg', { type: 'user_message', message: prompt });
  tell('item/completed', { item: { type: 'userMessage', clientId: uuid } });
  const spy = /\[fake:spy=([^\]]+)\]/.exec(prompt)?.[1];
  if (spy) {
    const token = process.env.MOIDA_RUN_TOKEN;
    const home = readdirSync(process.env.CODEX_HOME ?? '');
    writeFileSync(spy, JSON.stringify({ pid: process.pid, thread, resumed, prompt, token, home }));
  }
  if (prompt.includes('[fake:hang]') && !resumed) return;
  const text = resumed ? '이어서 끝' : '새로 끝';
  message('assistant', 'output_text', text);
  keep('event_msg', { type: 'task_complete', last_agent_message: text });
  tell('item/completed', { item: { type: 'agentMessage', id: 'm', text } });
  const usage = { inputTokens: 300, cachedInputTokens: 100, outputTokens: 20 };
  tell('thread/tokenUsage/updated', { tokenUsage: { total: usage, last: usage } });
  tell('turn/completed', { turn: { id, status: 'completed' } });
}

createInterface({ input: process.stdin })
  .on('line', (line) => {
    const { id, method, params } = JSON.parse(line);
    if (method === 'turn/start') {
      say({ id, result: { turn: { id: 'turn' } } });
      return turn(params.input[0].text, params.clientUserMessageId);
    }
    try {
      if (answers[method]) say({ id, result: answers[method](params) });
    } catch (e) {
      say({ id, error: { code: -32600, message: e.message } });
    }
  })
  .on('close', () => process.exit(0));
