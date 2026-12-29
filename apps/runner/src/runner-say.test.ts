import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, afterEach, before, beforeEach, describe, mock, test } from 'node:test';
import { Runner } from './runner';
import { RunnerConfig } from './runner-config';

// 이어서 말하기 (2026-12-29): 러너 고리 전체를 MCP 서버 흉내와 열린 입력을 받는 CLI 흉내에 붙인다.
// CLI 흉내는 실제 CLI(2.1.302 · 2.1.358)에서 잰 차례대로 낸다: 지시를 되돌려 알림 → 도구 → 도중의 말을 되돌려 알림 → 답

const SKILLS = resolve(__dirname, '../../../skills');

type Args = Record<string, unknown>;

const SCRIPT = (log: string) => `#!/usr/bin/env node
const { appendFileSync, existsSync, mkdirSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
if (process.argv[2] === '--version') { console.log('2.1.302 (Claude Code)'); process.exit(0); }
const args = process.argv.slice(2);
const at = args.indexOf('--resume');
const session_id = at < 0 ? 's1' : args[at + 1];
const out = (line) => console.log(JSON.stringify({ ...line, session_id }));
const note = (line) => appendFileSync(${JSON.stringify(log)}, JSON.stringify(line) + '\\n');
const inbox = []; let wake = () => {}; let closed = false;
require('node:readline').createInterface({ input: process.stdin })
  .on('line', (l) => { inbox.push(JSON.parse(l)); wake(); })
  .on('close', () => { closed = true; wake(); });
const next = async () => {
  while (inbox.length === 0 && !closed) await new Promise((done) => { wake = done; });
  const said = inbox.shift();
  if (said) out({ ...said, isReplay: true });
  return said && said.message.content;
};
(async () => {
  out({ type: 'system', subtype: 'init', cwd: process.cwd(), model: 'fake', apiKeySource: 'none', tools: [], mcp_servers: [] });
  const projects = join(process.env.CLAUDE_CONFIG_DIR, 'projects', 'x');
  mkdirSync(projects, { recursive: true });
  writeFileSync(join(projects, session_id + '.jsonl'), '{}');
  const prompt = await next();
  note({ start: at < 0 ? null : session_id, prompt, args });
  const answer = (result) => out({ type: 'result', subtype: 'success', is_error: false, result });
  if (prompt.includes('끝없이')) return setInterval(() => {}, 1000);
  if (prompt.includes('답부터')) answer('첫 답');
  if (prompt.includes('기다려')) { const said = await next(); note({ said }); answer('반영: ' + said.split('\\n').pop()); }
  else if (!prompt.includes('답부터')) answer('바로 답');
  for (;;) { const said = await next(); if (!said) break; note({ said }); answer('이어서: ' + said.split('\\n').pop()); }
})();
`;

let server: Server;
let url: string;
let calls: { tool: string; args: Args }[];
let report: (args: Args) => object;
let jobs: object[];
let dir: string;
let log: string;
let loop: Runner;
let running: Promise<void>;
const quiet = mock.method(console, 'log', () => {});

const reply = (res: ServerResponse, structuredContent: object) => {
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { structuredContent } }));
};

const answerOf = (tool: string, args: Args): object => {
  if (tool === 'next_jobs') return { jobs: jobs.splice(0) };
  if (tool === 'ai_login') return { token: 'server-token' };
  if (tool === 'report_progress') return { status: 'running', cancelled: false, ...report(args) };
  return { status: 'done' };
};

const sent = (tool: string) => calls.filter((c) => c.tool === tool).map((c) => c.args);
const heard = () =>
  sent('report_progress').flatMap((a) => ((a.heard as { n: number }[]) ?? []).map((h) => h.n));
const notes = async () =>
  (await readFile(log, 'utf8'))
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as { start?: string | null; prompt?: string; said?: string });

async function until(what: string, ready: () => boolean | Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 20_000;
  while (!(await ready())) {
    assert.ok(Date.now() < deadline, `기다렸지만 오지 않음: ${what}`);
    await new Promise((done) => setTimeout(done, 20));
  }
}

/** 듣는 대화 회차 하나 */
const turn = (
  id: string,
  instruction: string,
  over: { chat?: object; run?: object; updates?: object } = {},
) => ({
  task: {
    id,
    kind: 'general',
    title: '일',
    payload: { chat: { chatId: 'c1', turn: 1, history: [], ...over.chat } },
  },
  instruction,
  agent: { name: 'Moda', role: '', tool: 'claude' },
  run_token: 'moida_run_x',
  run_id: `run-${id}`,
  run: { lineage: 'chat-c1', keep: true, hears: true, ...over.run },
  chat_updates: over.updates ?? {},
});

before(async () => {
  server = createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => {
      const { params } = JSON.parse(raw) as { params: { name: string; arguments: Args } };
      calls.push({ tool: params.name, args: params.arguments });
      const body = answerOf(params.name, params.arguments);
      setTimeout(() => reply(res, body), 5);
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => {
  quiet.mock.restore();
  server.close();
  server.closeAllConnections();
});

beforeEach(async () => {
  calls = [];
  jobs = [];
  report = () => ({});
  dir = await mkdtemp(join(tmpdir(), 'runner-say-'));
  log = join(dir, 'log');
  const cli = join(dir, 'claude.cjs');
  await writeFile(log, '');
  await writeFile(cli, SCRIPT(log), { mode: 0o755 });
  const none = [null, null, null, null] as const;
  loop = new Runner(
    new RunnerConfig(url, 'device-token', {}, { claude: cli }, SKILLS, ...none, dir, 3, dir),
  );
  running = Promise.resolve();
});

afterEach(async () => {
  loop.stop();
  await running;
  await rm(dir, { recursive: true, force: true });
});

const textOf = (nth: number) =>
  String((sent('submit_result')[nth]?.result as Args | undefined)?.text);
const submitted = (n = 1) => until('결과를 보냄', () => sent('submit_result').length === n);

describe('이어서 말하기', () => {
  test('할 수 있는 엔진을 알리고, 일하는 중의 말을 넣어 답 하나로 끝낸다', async () => {
    // 서버는 읽었다고 할 때까지 같은 말을 되풀이해 보낸다
    report = () =>
      heard().includes(5) ? {} : { say: [{ n: 5, text: '파란색으로 password=hunter2hunter2' }] };
    jobs = [turn('t1', '기다려')];
    running = loop.run();
    await submitted();
    assert.deepEqual(sent('next_jobs')[0]?.hears, ['claude']);
    const [start, said, more] = await notes();
    assert.match(start?.prompt ?? '', /관리자가 이어서 한 말/);
    assert.match(said?.said ?? '', /^관리자가 이어서 한 말:\n파란색으로/);
    assert.doesNotMatch(said?.said ?? '', /hunter2/, '비밀값은 가린다');
    assert.equal(more, undefined, '한 번만 준다');
    assert.deepEqual(heard(), [5]);
    assert.match(textOf(0), /^반영: 파란색으로/);
  });

  test('답이 나오는 순간에 온 말: 읽었으면 두 답을 잇고, 읽지 못했으면 알리지 않는다', async () => {
    report = () => (heard().includes(2) ? {} : { say: [{ n: 2, text: '표로도' }] });
    jobs = [turn('t1', '답부터')];
    running = loop.run();
    await submitted();
    const text = textOf(0);
    const read = heard().includes(2);
    assert.equal(text, read ? '첫 답\n\n이어서: 표로도' : '첫 답');
    assert.equal(
      (await notes()).some((n) => n.said !== undefined),
      read,
      '읽은 말은 꼭 알린다',
    );
  });

  test('지시문에 실린 말은 다시 주지 않고 읽었다고 알린다', async () => {
    report = () => (heard().includes(1) ? {} : { say: [{ n: 1, text: '이미 실린 말' }] });
    jobs = [turn('t1', '바로', { updates: { appended: [{ n: 1, text: '이미 실린 말' }] } })];
    running = loop.run();
    await submitted();
    const [start, said] = await notes();
    assert.match(start?.prompt ?? '', /- 이미 실린 말/);
    assert.equal(said, undefined);
    assert.deepEqual(heard(), [1]);
  });

  test('옛 서버(hears 없음)면 예전처럼 띄운다', async () => {
    jobs = [turn('t1', '바로', { run: { hears: undefined } })];
    running = loop.run();
    await submitted();
    // 이 흉내 CLI는 stream-json 줄만 읽으므로 글로 받으면 첫 줄에서 끝난다
    assert.equal(sent('submit_result')[0]?.status, 'failed');
    assert.deepEqual(await notes(), []);
    assert.deepEqual(heard(), []);
  });

  test('멈추고 바꾸기: 끊긴 세션을 다시 열어 잇는다. 그냥 멈춘 뒤의 새 회차는 새로 시작한다', async () => {
    let stop = '';
    report = (args) => ({ cancelled: args.task_id === stop });
    jobs = [turn('t1', '끝없이')];
    running = loop.run();
    await until('첫 회차가 뜸', async () => (await notes()).length === 1);
    await until('세션을 알림', () => sent('report_progress').some((a) => a.cli_session));
    // 앞 회차가 꺼지기 전에 바꾼 회차가 온다
    stop = 't1';
    const redirect = { turn: 1, before: '앞 지시' };
    jobs = [
      turn('t2', '바로', {
        chat: { turn: 2, redirect, history: [{ from: 'owner', text: '읽지 못한 말' }] },
        run: { resume: { cli_session: 's1' } },
      }),
    ];
    await submitted();
    const second = (await notes())[1];
    assert.equal(second?.start, 's1');
    assert.match(second?.prompt ?? '', /읽지 못한 말/);

    stop = 't3';
    jobs = [turn('t3', '끝없이', { chat: { turn: 3 }, run: { resume: { cli_session: 's1' } } })];
    await until('셋째 회차가 꺼짐', () => sent('report_progress').some((a) => a.task_id === 't3'));
    await new Promise((done) => setTimeout(done, 1_500));
    jobs = [turn('t4', '바로', { chat: { turn: 4 }, run: { resume: { cli_session: 's1' } } })];
    await submitted(2);
    assert.equal((await notes()).at(-1)?.start, null, '하던 중에 끊긴 세션은 잇지 않는다');
  });
});
