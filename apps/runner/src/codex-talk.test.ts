import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { CODEX_SESSIONS } from './cli-sessions';
import { CodexCli } from './codex-cli';
import { Job } from './job';
import { Json } from './json';
import { LineagePlace } from './lineage-store';
import { LiveDraft } from './live-draft';
import type { Redactor } from './redactor';
import { RunInbox } from './run-inbox';
import { REPO_PROMPTS } from './testing/repo-prompts';

// 일하는 도중에 말을 받는 Codex (2026-12-30). 흉내 CLI는 실제 app-server(0.164.0 · 0.180.0)에서 잰 차례대로 답한다.
// 지시문의 표시로 할 일을 정한다: 기다려(도구를 돌리다 말을 받는다) · 늦게(차례를 끝내며 말을 거절한다) · 물어(승인을 묻는다)
// · 하위(하위 에이전트의 대화가 먼저 끝난다)
// 이어받을 세션의 이름으로 정한다: gone(거절) · quiet(앞 실행까지의 합을 알려 주지 않는다) · 그 밖(답보다 먼저 알려 준다)
// · 끝없이 · 실패 · 죽어(차례 도중에 코드 0으로 끝난다)

const SCRIPT = (log: string) => `#!/usr/bin/env node
const { appendFileSync } = require('node:fs');
const note = (line) => appendFileSync(${JSON.stringify(log)}, JSON.stringify(line) + '\\n');
const out = (line) => process.stdout.write(JSON.stringify(line) + '\\n');
const [how, ...args] = process.argv.slice(2);
note({ how, args });
if (how === 'exec') {
  process.stdin.resume().on('end', () => {
    out({ type: 'thread.started', thread_id: 'plain' });
    out({ type: 'item.completed', item: { type: 'agent_message', text: 'exec 답' } });
    out({ type: 'turn.completed', usage: { input_tokens: 5, output_tokens: 1 } });
  });
} else if (process.env.LANG === 'broken') process.exit(2);
else {
  let turn = 0, mode = '', said = [], base = 0;
  const sum = (n) => ({ inputTokens: 100 * n, cachedInputTokens: 40 * n, outputTokens: 10 * n });
  const tell = (method, params) => out({ method, params });
  const item = (at, value) => tell('item/' + at, { item: value });
  const read = (params) => item('completed', { type: 'userMessage', clientId: params.clientUserMessageId, content: params.input });
  const answer = (text) => {
    item('started', { type: 'agentMessage', id: 'm', text: '' });
    tell('item/agentMessage/delta', { itemId: 'm', delta: text });
    item('completed', { type: 'agentMessage', id: 'm', text });
    tell('thread/tokenUsage/updated', { tokenUsage: { total: sum(base + turn), last: sum(1) } });
    tell('turn/completed', { turn: { id: 't' + turn, status: 'completed' } });
  };
  require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
    const { id, method, params, error } = JSON.parse(line);
    note({ method, params, error });
    const ok = (result) => out({ id, result });
    if (error) return answer('거절됨');
    if (method === 'initialize') return ok({});
    if (method === 'model/list')
      return ok({ data: [{ model: 'gpt-x', isDefault: false, defaultReasoningEffort: 'high' }, { model: 'gpt-d', isDefault: true, defaultReasoningEffort: 'low' }] });
    if (method === 'thread/fork')
      return params.threadId === 'gone'
        ? out({ id, error: { code: -32600, message: 'no rollout found' } })
        : ((base = 7), ok({ thread: { id: 'forked' }, model: params.model }));
    if (method === 'thread/resume') {
      if (params.threadId === 'gone') return out({ id, error: { code: -32600, message: 'no rollout found' } });
      base = 7;
      if (params.threadId !== 'quiet')
        tell('thread/tokenUsage/updated', { threadId: params.threadId, tokenUsage: { total: sum(7), last: sum(1) } });
      return ok({ thread: { id: params.threadId }, model: params.model });
    }
    if (method === 'thread/start')
      return process.env.LANG === 'nothread' ? out({ id, error: { code: 1, message: 'no' } }) : ok({ thread: { id: 'th' }, model: 'gpt-x' });
    if (method === 'turn/start') {
      turn += 1;
      const text = params.input[0].text;
      if (turn === 1) mode = ['기다려', '늦게', '물어', '하위', '끝없이', '실패', '죽어'].find((m) => text.includes('[' + m + ']')) ?? '';
      ok({ turn: { id: 't' + turn } });
      tell('turn/started', { turn: { id: 't' + turn } });
      read(params);
      if (turn > 1) return answer('둘째: ' + text.split('\\n').pop());
      if (mode === '기다려') return item('started', { type: 'mcpToolCall', id: 'c', server: 'moida', tool: 'chat_read', arguments: {} });
      if (mode === '하위') {
        const sub = { threadId: 'sub', turn: { id: 'x', status: 'completed' } };
        tell('turn/started', sub);
        tell('item/completed', { threadId: 'sub', item: { type: 'agentMessage', id: 's', text: '하위 답' } });
        tell('turn/completed', sub);
        return answer('본 답');
      }
      if (mode === '물어') return out({ id: 'q1', method: 'item/fileChange/requestApproval', params: {} });
      if (mode === '실패') return tell('turn/completed', { turn: { id: 't1', status: 'failed', error: { message: '한도를 넘었다' } } });
      if (mode === '죽어') return process.exit(0);
      if (mode === '늦게' || mode === '끝없이') return;
      return answer('바로 답');
    }
    if (method === 'turn/steer') {
      if (mode === '늦게') {
        mode = '';
        // 실제 CLI처럼 거절과 끝 알림의 순서는 정해져 있지 않다
        out({ id, error: { code: -32600, message: 'no active turn to steer' } });
        return answer('첫 답');
      }
      ok({ turnId: params.expectedTurnId });
      read(params);
      said.push(params.input[0].text.split('\\n').pop());
      if (said.length === 2) answer('반영: ' + said.join(' · '));
    }
  }).on('close', () => process.exit(0));
}
`;

let dir: string;
let log: string;
let lang: string | undefined;

beforeEach(async () => {
  lang = process.env.LANG;
  dir = await mkdtemp(join(tmpdir(), 'codex-talk-'));
  log = join(dir, 'log');
  await writeFile(log, '');
  await writeFile(join(dir, 'codex'), SCRIPT(log), { mode: 0o755 });
});

afterEach(async () => {
  if (lang === undefined) delete process.env.LANG;
  else process.env.LANG = lang;
  await rm(dir, { recursive: true, force: true });
});

interface Note {
  how?: string;
  args?: string[];
  method?: string;
  params?: { input?: { text: string }[]; [name: string]: unknown };
  error?: object;
}

const notes = async () =>
  (await readFile(log, 'utf8'))
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Note);

/**
 * 듣는 대화 회차 하나를 띄운다. from: 세션 키의 자리에서 이어받을 세션 (빈 글이면 자리만, null이면 자리도 없이).
 * fork: 갈라 열 터미널의 세션
 */
async function started(
  instruction: string,
  hears = true,
  from: string | null = null,
  agent = {},
  fork: string | null = null,
) {
  const job = Job.from(
    Json.of({
      task: {
        id: 't',
        kind: 'general',
        title: '일',
        payload: { chat: { chatId: 'c', turn: 2, history: [{ from: 'owner', text: '앞 질문' }] } },
      },
      instruction,
      agent: { name: 'Moda', role: '', tool: 'codex', ...agent },
      run_token: 'moida_run_x',
      run: { lineage: 'chat-c', keep: true, hears, fork: fork && { cli_session: fork } },
    }),
  );
  const cli = new CodexCli(join(dir, 'codex'), '{}', 'http://127.0.0.1:1/mcp', dir);
  const place = from === null ? null : new LineagePlace(join(dir, 'place'), CODEX_SESSIONS);
  if (place) await mkdir(place.root, { recursive: true });
  const start = fork
    ? job.lineage?.started(null, '/me/rollout.jsonl')
    : job.lineage?.started(from || null);
  const ready = job.withLineage(start ?? null);
  const workspace = await cli.open(ready, null, place);
  const stream = cli.stream();
  const inbox = new RunInbox();
  const live = new LiveDraft(async () => true, { clean: (t: string) => t } as Redactor);
  const seen: string[] = [];
  const heard: number[] = [];
  const child = cli.start(ready, workspace, REPO_PROMPTS, (line) => {
    live.read(line, stream.read(line));
    inbox.follow(stream);
    seen.push(live.snapshot().text);
    heard.push(...inbox.takeRead());
  });
  inbox.attach(child, ({ text, photos }) => ({
    text: `관리자:\n${text}`,
    photos: photos?.map((p) => p.id),
  }));
  const end = async () => {
    const exit = await child.exited;
    await live.stop();
    await workspace.remove();
    return exit;
  };
  return { inbox, stream, child, heard, seen, end };
}

async function until(ready: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!(await ready())) {
    assert.ok(Date.now() < deadline, '기다렸지만 오지 않음');
    await new Promise((done) => setTimeout(done, 10));
  }
}
const asked = (method: string) => async () => (await notes()).some((n) => n.method === method);

describe('일하는 도중에 말을 받는 Codex', () => {
  test('띄우기 전과 도중에 온 말을 도는 차례에 끼우고 답 하나로 끝낸다', async () => {
    const run = await started('[기다려]');
    run.inbox.receive([{ n: 1, text: '파랑 password=hunter2hunter2' }]);
    await until(asked('turn/steer'));
    run.inbox.receive([{ n: 2, text: '크게', photos: [{ id: '/w/photo-1.png', title: '화면' }] }]);
    assert.equal((await run.end()).code, 0);
    assert.deepEqual(run.heard, [1, 2]);
    assert.match(run.stream.finalText, /^반영: 파랑 .* · 크게$/);
    assert.equal(run.stream.failure, null);
    assert.equal(run.stream.model, 'gpt-x');
    assert.equal(run.stream.sessionId, 'th');
    assert.equal(run.stream.usage.input, 60);
    assert.ok(run.seen.includes(run.stream.finalText), '답이 써지는 대로 보인다');
    const all = await notes();
    assert.deepEqual(all[0], { how: 'app-server', args: ['--strict-config'] });
    assert.doesNotMatch(JSON.stringify(all), /hunter2/, '비밀값은 가린다');
    const steered = all
      .filter((n) => n.method === 'turn/steer')
      .map((n) => n.params?.input?.slice(1));
    assert.deepEqual(steered, [[], [{ type: 'localImage', path: '/w/photo-1.png' }]]);
  });

  test('그 차례가 막 끝나 거절된 말은 새 차례로 주고 두 답을 잇는다', async () => {
    const run = await started('[늦게]');
    run.inbox.receive([{ n: 3, text: '늦은 말' }]);
    assert.equal((await run.end()).code, 0);
    assert.deepEqual(run.heard, [3]);
    assert.equal(run.stream.finalText, '첫 답\n\n둘째: 늦은 말');
    assert.equal(run.stream.usage.input, 120, '두 차례의 합');
  });

  test('권한을 더 달라는 물음은 거절한다', async () => {
    const run = await started('[물어]');
    assert.equal((await run.end()).code, 0);
    assert.equal(run.stream.finalText, '거절됨');
    assert.ok((await notes()).some((n) => n.error !== undefined));
  });

  test('하위 에이전트의 대화가 끝나도 이 대화는 이어진다', async () => {
    const run = await started('[하위]');
    assert.equal((await run.end()).code, 0);
    assert.equal(run.stream.finalText, '본 답');
  });

  test('실패한 차례는 그 까닭을 남기고 끝난다', async () => {
    const run = await started('[실패]');
    await run.end();
    assert.equal(run.stream.failure, '한도를 넘었다');
  });

  test('차례 도중에 꺼지면 코드가 0이어도 실패다. 끄면 다시 띄우지 않는다', async () => {
    const died = await started('[죽어]');
    assert.equal((await died.end()).code, 1);
    const killed = await started('[끝없이]');
    await until(async () => (await notes()).filter((n) => n.method === 'turn/start').length === 2);
    await killed.child.kill();
    await killed.end();
    assert.equal(
      (await notes()).some((n) => n.how === 'exec'),
      false,
    );
  });

  test('앞 세션을 이어받는다: 앞 대화는 빼고, 이번 모델 · 강도 · 폴더 제한을 알려 주고, 토큰은 이번 몫만', async () => {
    const run = await started('바로', true, 'th-1');
    assert.equal((await run.end()).code, 0);
    assert.equal(run.stream.sessionId, 'th-1');
    assert.equal(run.stream.resumed, true);
    assert.equal(run.stream.usage.input, 60);
    const all = await notes();
    const { params } = all.find((n) => n.method === 'thread/resume') ?? {};
    const { threadId, model, config, sandbox } = params ?? {};
    assert.deepEqual(
      { threadId, model, config, sandbox },
      {
        threadId: 'th-1',
        model: 'gpt-d',
        config: { model_reasoning_effort: 'low' },
        sandbox: 'workspace-write',
      },
      '비워 둔 모델은 CLI의 기본',
    );
    const text = all.find((n) => n.method === 'turn/start')?.params?.input?.[0]?.text ?? '';
    assert.match(text, /^# 이어서 하는 실행/);
    assert.doesNotMatch(text, /앞 질문/);
  });

  test('앞 실행까지의 합을 알려 주지 않아도 이번 몫만 센다. 정한 모델 · 강도는 그대로', async () => {
    const run = await started('바로', false, 'quiet', { model: 'gpt-x', effort: 'medium' });
    assert.equal((await run.end()).code, 0);
    assert.equal(run.stream.usage.input, 60);
    const { params } = (await notes()).find((n) => n.method === 'thread/resume') ?? {};
    assert.equal(params?.model, 'gpt-x');
    assert.deepEqual(params?.config, { model_reasoning_effort: 'medium' });
  });

  test('터미널의 세션은 갈라 연다: 새 번호로 남기고, 묻지 않는 방식과 이번 값을 알려 준다', async () => {
    const run = await started('바로', true, '', {}, 'own-1');
    assert.equal((await run.end()).code, 0);
    assert.equal(run.stream.sessionId, 'forked');
    assert.equal(run.stream.resumed, true);
    assert.equal(run.stream.usage.input, 60, '터미널에서 쓴 토큰은 세지 않는다');
    const all = await notes();
    const { params } = all.find((n) => n.method === 'thread/fork') ?? {};
    assert.equal(params?.threadId, 'own-1');
    assert.equal(params?.approvalPolicy, 'never', '원본은 물어보는 방식일 수 있다');
    assert.equal(params?.sandbox, 'workspace-write');
    assert.equal(params?.model, 'gpt-d');
    const text = all.find((n) => n.method === 'turn/start')?.params?.input?.[0]?.text ?? '';
    assert.match(text, /^# 터미널에서 하던 일을 이어서/);
    assert.doesNotMatch(text, /앞 질문/);
  });

  test('갈라 열지 못하면 앞 대화를 글로 실어 새로 시작한다', async () => {
    const run = await started('바로', true, '', {}, 'gone');
    assert.equal((await run.end()).code, 0);
    assert.equal(run.stream.sessionId, 'th');
    assert.equal(run.stream.resumed, false);
    const all = await notes();
    const text = all.find((n) => n.method === 'turn/start')?.params?.input?.[0]?.text ?? '';
    assert.match(text, /앞 질문/);
  });

  test('이어받지 못하면 앞 대화를 글로 실어 새로 시작하고, 이어받았다고 하지 않는다', async () => {
    const run = await started('바로', true, 'gone');
    assert.equal((await run.end()).code, 0);
    assert.equal(run.stream.sessionId, 'th');
    assert.equal(run.stream.resumed, false);
    assert.equal(run.stream.usage.input, 60);
    const all = await notes();
    assert.equal(all.find((n) => n.method === 'thread/start')?.params?.ephemeral, false);
    const text = all.find((n) => n.method === 'turn/start')?.params?.input?.[0]?.text ?? '';
    assert.match(text, /앞 질문/);
    assert.doesNotMatch(text, /이어서 하는 실행/);
  });

  test('세션을 남기는 일은 듣지 않아도 app-server로 새 세션을 남긴다', async () => {
    const run = await started('바로', false, '');
    assert.equal((await run.end()).code, 0);
    const all = await notes();
    assert.equal(all[0]?.how, 'app-server');
    assert.equal(all.find((n) => n.method === 'thread/start')?.params?.ephemeral, false);
  });

  for (const [why, value] of [
    ['app-server가 뜨지 않으면', 'broken'],
    ['대화를 열지 못하면', 'nothread'],
  ])
    test(`${why} codex exec로 다시 띄우고, 도중의 말은 읽었다고 하지 않는다`, async () => {
      process.env.LANG = value;
      const run = await started('바로');
      run.inbox.receive([{ n: 4, text: '말' }]);
      assert.equal((await run.end()).code, 0);
      assert.equal(run.stream.finalText, 'exec 답');
      assert.equal(run.stream.sessionId, 'plain');
      assert.deepEqual(run.heard, []);
    });

  test('듣지 않는 실행은 처음부터 codex exec', async () => {
    const run = await started('바로', false);
    assert.equal((await run.end()).code, 0);
    assert.deepEqual(
      (await notes()).flatMap((n) => n.how ?? []),
      ['exec'],
    );
  });
});
