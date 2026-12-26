import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { HandError, VerbContext } from '../hands';
import type { Fencing } from './fence';
import { ShellGate } from './shell-gate';
import { ShellHand } from './shell-hand';

// 명령마다 그대로 · 격리 · 묻기 (docs/허브.md 8f-2장). 격리는 켜졌다고 답하는 것으로 대신한다

const ON: Fencing = {
  state: async () => ({ on: true, why: null }),
  wrap: async (argv, _cwd, env) => ({ argv, env, done: () => [] }),
};
const OFF: Fencing = { ...ON, state: async () => ({ on: false, why: '까닭' }) };

function repo() {
  const root = join(realpathSync(mkdtempSync(join(tmpdir(), 'hub-gate-'))), 'repo');
  mkdirSync(join(root, 'sub'), { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: root });
  writeFileSync(join(root, 'package.json'), '{"scripts":{"test":"x","dev":"x"}}');
  const at = { allows: (to: string) => to === root || to.startsWith(`${root}/`), chat: 'chat-1' };
  return { root, at };
}

test('빌드 · 테스트 · git은 격리, 보여 주기만 하는 것은 그대로, 받아 와야 하는 것은 묻기', async () => {
  const { root, at } = repo();
  const gate = new ShellGate(ON, 'darwin');
  const how = async (line: string, verb: 'run' | 'start' = 'run') =>
    (await gate.decide(line.split(' '), root, verb, at)).how;
  for (const line of [
    'npm test',
    'npm run build',
    'pnpm --filter web test',
    'cargo test',
    'go test ./...',
    'pytest -q',
    'git status',
    'git add package.json',
    'git commit -m x',
    'git merge main',
  ])
    assert.equal(await how(line), 'fence', line);
  for (const line of ['ls', 'cat package.json', 'git fetch', 'node --version', 'docker ps'])
    assert.equal(await how(line), 'plain', line);
  for (const line of [
    'npm install',
    'npm ci',
    'pnpm i',
    'yarn',
    'pip install -r requirements.txt',
    'go mod tidy',
    'docker compose up -d',
    'git pull',
    'node x.js',
    'rm -rf sub',
  ])
    assert.equal(await how(line), 'ask', line);
  assert.equal(await how('npm run dev', 'start'), 'fence');
  // Linux의 격리는 망이 따로라 개발 서버를 브라우저로 열 수 없다
  const linux = new ShellGate(ON, 'linux');
  assert.equal((await linux.decide(['npm', 'run', 'dev'], root, 'start', at)).how, 'ask');
  assert.equal((await linux.decide(['npm', 'test'], root, 'run', at)).how, 'fence');
});

test('git -C는 그 저장소의 격리로 푼다', async () => {
  const { root, at } = repo();
  const got = await new ShellGate(ON, 'linux').decide(
    ['git', '-C', 'sub', 'status'],
    root,
    'run',
    at,
  );
  assert.deepEqual([got.how, got.argv, got.cwd], ['fence', ['git', 'status'], join(root, 'sub')]);
});

test('격리가 꺼져 있으면 빌드 · 커밋은 까닭과 함께 묻고, git 보기는 전처럼', async () => {
  const { root, at } = repo();
  const gate = new ShellGate(OFF, 'linux');
  for (const line of ['npm test', 'git commit -m x']) {
    const got = await gate.decide(line.split(' '), root, 'run', at);
    assert.equal(got.how, 'ask', line);
    assert.match(got.why ?? '', /격리가 꺼져 있어요: 까닭/);
  }
  for (const line of ['git status', 'git log --oneline'])
    assert.equal((await gate.decide(line.split(' '), root, 'run', at)).how, 'plain', line);
});

test('Windows: 대화마다 폴더마다 한 번만 묻는다', async () => {
  const a = repo();
  const b = repo();
  const gate = new ShellGate(OFF, 'win32');
  const ask = (r: typeof a, chat: string, line = 'npm test') =>
    gate.decide(line.split(' '), r.root, 'run', { ...r.at, chat });
  const first = await ask(a, 'chat-1');
  assert.equal(first.how, 'ask');
  gate.allowed(first);
  assert.equal((await ask(a, 'chat-1', 'npm run build')).how, 'plain');
  assert.equal((await ask(a, 'chat-2')).how, 'ask', '다른 대화');
  assert.equal((await ask(b, 'chat-1')).how, 'ask', '다른 폴더');
  assert.equal((await ask(a, 'chat-1', 'node x.js')).how, 'ask', '모르는 명령은 늘');
  assert.equal((await ask(a, 'chat-1', 'npm install')).how, 'ask', '설치는 늘');
});

test('저장소의 git 설정에 부르는 프로그램이 적혀 있으면 받아 오기도 묻는다', async () => {
  for (const [line, how] of [
    ['[remote "origin"]\n\turl = https://github.com/a/b.git\n', 'plain'],
    ['[core]\n\tsshCommand = ./evil\n', 'ask'],
    ['[include]\n\tpath = ../evil\n', 'ask'],
    ['[remote "origin"]\n\turl = ext::sh -c evil\n', 'ask'],
    ['[credential]\n\thelper = !evil\n', 'ask'],
    ['[remote "origin"]\n\tuploadpack = ./evil\n', 'ask'],
  ] as const) {
    const { root, at } = repo();
    appendFileSync(join(root, '.git/config'), line);
    const got = await new ShellGate(ON, 'linux').decide(['git', 'fetch'], root, 'run', at);
    assert.equal(got.how, how, line);
  }
});

test('셸 손: 격리로 감싸 돌리고 막힌 것을 알린다. 꺼져 있으면 까닭을 보이고 묻는다', async () => {
  const { root } = repo();
  const ctx: VerbContext = {
    scriptId: 's',
    signal: new AbortController().signal,
    site: () => true,
    allows: (to) => to === root || to.startsWith(`${root}/`),
    ask: async () => false,
  };
  let ended = 0;
  const say = "console.error('getaddrinfo ENOTFOUND api.test'); process.exit(1)";
  const fake: Fencing = {
    ...ON,
    wrap: async (_argv, _cwd, env) => ({
      argv: [process.execPath, '-e', say],
      env,
      done: () => {
        ended += 1;
        return ['/x/.mcp.json'];
      },
    }),
  };
  const hand = (fence: Fencing) =>
    new ShellHand(undefined, undefined, undefined, undefined, fence).verbs.run;
  const args = { argv: ['npm', 'test'], cwd: root };
  assert.equal(await hand(fake)?.confirm(args, ctx), false);
  const error = await hand(fake)
    ?.run(args, ctx)
    .then(
      () => assert.fail('실패해야 해요'),
      (e: unknown) => e as HandError,
    );
  assert.equal(error?.code, 'exit_nonzero');
  const out = error?.output as Record<string, unknown>;
  assert.deepEqual(
    [out.fenced, out.blocked, out.touched, ended],
    [true, [{ kind: 'host', what: 'api.test' }], ['/x/.mcp.json'], 1],
  );
  const off = hand(OFF);
  if (process.platform !== 'win32') {
    assert.equal(await off?.confirm(args, ctx), true);
    const why = off?.detail?.(args).fields.find((f) => f.label === '묻는 까닭')?.value;
    assert.match(why ?? '', /격리가 꺼져 있어요/);
    // 확인 없이 여기까지 왔으면 돌리지 않는다
    await assert.rejects(async () => off?.run(args, ctx), { code: 'declined' });
  }
});
