import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { AppModa } from './app-moda';
import { readLive } from './ask/live-line';
import type { LocalScripts } from './local/local-scripts';
import type { RunnerSpawn } from './moda-runner';
import { OwnClaude } from './own-claude';
import { OwnCodex } from './own-codex';

class FakeChild extends EventEmitter {
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  killed = 0;
  kill(): boolean {
    this.killed += 1;
    return true;
  }
}

function setup() {
  const children: FakeChild[] = [];
  const authFiles: (string | undefined)[] = [];
  const launch: RunnerSpawn = (_node, _args, env) => {
    authFiles.push(env.MOIDA_CODEX_AUTH_FILE);
    const child = new FakeChild();
    children.push(child);
    return child as unknown as ReturnType<RunnerSpawn>;
  };
  const dir = mkdtempSync(join(tmpdir(), 'app-moda-'));
  const claude = new OwnClaude(join(dir, 'claude.json'));
  const codex = new OwnCodex(join(dir, 'codex.json'));
  const files = { main: '/app/runner/main.js', skills: '/app/skills' };
  const told: (string | null)[] = [];
  const moda = new AppModa((body) => told.push(body), claude, codex, files, launch);
  const left: (string | null)[] = [];
  const scripts = {
    left: (id: string | null) => left.push(id),
    takeSpent: () => ({ screen: 3000, hands: 1000, person: 0 }),
  } as unknown as LocalScripts;
  const login = () => moda.start('https://moida.example', () => Promise.resolve('tok'), scripts);
  return { children, moda, left, login, authFiles, told };
}

test('러너가 일을 놓으면 그 일의 스크립트를, 러너가 꺼지면 모두 멈춘다', async () => {
  const { children, moda, left, login } = setup();
  try {
    login();
    moda.join();
    const line = (taskId: string, state: string) =>
      children[0]?.stdout.write(`live ${JSON.stringify({ taskId, state })}\n`);
    for (const state of ['work', 'waiting', 'done', 'failed', 'gone']) line(`t-${state}`, state);
    for (let i = 0; i < 100 && left.length < 3; i++) await new Promise((r) => setTimeout(r, 5));
    assert.deepEqual(left, ['t-done', 't-failed', 't-gone'], '하는 중 · 승인을 기다림은 둔다');
    children[0]?.emit('exit', 1, null);
    for (let i = 0; i < 100 && left.length < 4; i++) await new Promise((r) => setTimeout(r, 5));
    assert.equal(left.at(-1), null);
  } finally {
    moda.stop();
  }
});

test('Moda가 일한 시간에서 이 컴퓨터가 쓴 시간을 뗀다', async () => {
  const { children, moda, login, told } = setup();
  try {
    login();
    moda.join();
    told.length = 0;
    const line = { taskId: 't', state: 'done', spent: { moda: 9000 } };
    children[0]?.stdout.write(`live ${JSON.stringify(line)}\n`);
    for (let i = 0; i < 100 && told.length < 1; i++) await new Promise((r) => setTimeout(r, 5));
    assert.deepEqual(readLive(told[0] ?? '')?.spent, {
      ready: 0,
      moda: 5000,
      screen: 3000,
      hands: 1000,
      person: 0,
    });
  } finally {
    moda.stop();
  }
});

test('러너는 서버가 이 컴퓨터를 안 뒤에 뜬다. 다시 붙어도 하나, 로그인을 바꾸면 바로 다시', async () => {
  const { children, moda, login } = setup();
  const tokens = ['a', 'b'].map((c) => `sk-ant-oat01-${c.repeat(24)}`);
  try {
    login();
    assert.equal(children.length, 0, 'welcome 전에는 일을 묻지 않는다');
    moda.useClaude(tokens[0] as string);
    assert.equal(children.length, 0, 'welcome 전에 로그인을 바꿔도');
    moda.join();
    moda.join();
    assert.equal(children.length, 1, '다시 붙어도 하나');
    moda.useClaude(tokens[1] as string);
    assert.deepEqual([children.length, children[0]?.killed], [2, 1], '새 로그인으로 바로 다시');
    login();
    assert.equal(children.length, 2, '다시 로그인하면 새 연결의 welcome을 기다린다');
    moda.join();
    assert.equal(children.length, 3);
  } finally {
    moda.stop();
  }
});

test('Codex 로그인은 파일의 자리만 러너에 알린다. 지우면 다시 띄운 러너는 모른다', () => {
  const { children, moda, login, authFiles } = setup();
  try {
    login();
    moda.join();
    assert.equal(moda.useCodex('{"tokens":{}}'), false);
    assert.equal(children.length, 1, '로그인이 아니면 그대로 둔다');
    const auth = JSON.stringify({ tokens: { refresh_token: 'r', account_id: 'a' } });
    assert.equal(moda.useCodex(auth), true);
    assert.equal(moda.codexOn, true);
    moda.useCodex(null);
    assert.equal(moda.codexOn, false);
    assert.deepEqual(
      authFiles.map((f) => f?.endsWith('codex.json')),
      [undefined, true, undefined],
    );
  } finally {
    moda.stop();
  }
});
