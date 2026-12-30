import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { ModaRunner, type RunnerSpawn } from './moda-runner';

class FakeChild extends EventEmitter {
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  readonly written: string[] = [];
  killed: string | null = null;
  constructor() {
    super();
    this.stdin.on('data', (b: Buffer) => this.written.push(b.toString()));
  }
  kill(signal: string): boolean {
    this.killed = signal;
    return true;
  }
}

const tick = () => new Promise((r) => setImmediate(r));

test('러너를 서버 주소 · 표준 입력 토큰 · 실은 스킬로 띄우고, 출력은 로그로 돌린다', async () => {
  const children: FakeChild[] = [];
  const seen: { args: readonly string[]; env: NodeJS.ProcessEnv }[] = [];
  const launch: RunnerSpawn = (_node, args, env) => {
    const child = new FakeChild();
    children.push(child);
    seen.push({ args, env });
    return child as unknown as ReturnType<RunnerSpawn>;
  };
  const logs: string[] = [];
  const runner = new ModaRunner(
    { main: '/app/runner/main.js', skills: '/app/skills' },
    'https://moida.example',
    () => Promise.resolve('tok-1'),
    (line) => logs.push(line),
    launch,
    '/app/node',
  );
  runner.start();
  runner.start();
  await tick();
  assert.equal(children.length, 1, '두 번 켜도 하나');
  assert.deepEqual(seen[0]?.args, ['/app/runner/main.js']);
  assert.equal(seen[0]?.env.MOIDA_RUNNER_URL, 'https://moida.example');
  assert.equal(seen[0]?.env.MOIDA_RUNNER_TOKEN_STDIN, '1');
  assert.equal(seen[0]?.env.MOIDA_SKILLS_DIR, '/app/skills');
  assert.equal(seen[0]?.env.MOIDA_RUNNER_TOKEN, undefined, '토큰은 환경 변수로 주지 않는다');
  await tick();
  assert.deepEqual(children[0]?.written, ['folders []\n', 'token tok-1\n']);
  // 작업 폴더의 쓰기 권한 (L1): 바뀔 때만 다시 보낸다
  runner.useFolders(['/Users/me/code']);
  runner.useFolders(['/Users/me/code']);
  await tick();
  assert.deepEqual(children[0]?.written.slice(2), ['folders ["/Users/me/code"]\n']);
  children[0]?.stdout.write('러너를 시작했어요\n');
  await tick();
  assert.deepEqual(logs, ['러너를 시작했어요']);
  runner.stop();
  assert.equal(children[0]?.killed, 'SIGTERM');
  assert.equal(runner.running, false);
});

test('앱에 러너가 실려 있지 않으면(개발 빌드) 띄우지 않는다', () => {
  let launched = 0;
  const runner = new ModaRunner(
    null,
    'https://x',
    () => Promise.resolve('t'),
    () => {},
    () => {
      launched += 1;
      return new FakeChild() as unknown as ReturnType<RunnerSpawn>;
    },
  );
  runner.start();
  assert.equal(launched, 0);
  assert.equal(ModaRunner.bundled('/nowhere/dist/src'), null);
});

test('러너가 끝나면 다시 띄운다. 멈춘 뒤에는 띄우지 않는다', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const children: FakeChild[] = [];
  const runner = new ModaRunner(
    { main: 'm', skills: 's' },
    'https://x',
    () => Promise.resolve('t'),
    () => {},
    () => {
      const child = new FakeChild();
      children.push(child);
      return child as unknown as ReturnType<RunnerSpawn>;
    },
  );
  runner.start();
  children[0]?.emit('exit', 1);
  assert.equal(runner.running, false);
  t.mock.timers.tick(5_000);
  assert.equal(children.length, 2, '5초 뒤 다시');
  runner.stop();
  children[1]?.emit('exit', 0);
  t.mock.timers.tick(60_000);
  assert.equal(children.length, 2);
});

test('지난 세션 붙이기의 부탁 (F1): 답은 부탁한 쪽에, 다른 출력은 로그로. 러너가 끝나면 failed', async () => {
  const child = new FakeChild();
  const logs: string[] = [];
  const runner = new ModaRunner(
    { main: '/app/runner/main.js', skills: '/app/skills' },
    'https://moida.example',
    () => Promise.resolve('tok-1'),
    (line) => logs.push(line),
    () => child as unknown as ReturnType<RunnerSpawn>,
    '/app/node',
  );
  const ask = { request: '이어서', client: 'codex:c1', cwd: null, token: 'mem', ms: 5000 };
  assert.equal((await runner.context(ask)).state, 'failed', '띄우기 전');
  runner.start();
  const waiting = runner.context(ask);
  await tick();
  const line = child.written
    .join('')
    .split('\n')
    .find((l) => l.startsWith('context '));
  const sent = JSON.parse((line ?? '').slice('context '.length));
  assert.deepEqual({ ...sent, id: undefined }, { ...ask, id: undefined });
  const answer = `context ${JSON.stringify({ id: sent.id, state: 'attached', text: '지난 글' })}\n`;
  child.stdout.write(`일하는 중\n${answer.slice(0, 30)}`);
  child.stdout.write(answer.slice(30));
  assert.deepEqual(await waiting, { state: 'attached', text: '지난 글' });
  assert.deepEqual(logs, ['일하는 중'], '답은 로그에 남기지 않는다');
  assert.equal((await runner.context({ ...ask, ms: 10 })).state, 'failed', '늦음');
  const cut = runner.context(ask);
  child.emit('exit', 1);
  assert.equal((await cut).state, 'failed');
  runner.stop();
});

test('러너가 물은 터미널 세션의 파일을 같은 번호의 줄로 답한다 (5p-7)', async () => {
  const child = new FakeChild();
  const logs: string[] = [];
  const runner = new ModaRunner(
    { main: '/app/runner/main.js', skills: '/app/skills' },
    'https://moida.example',
    () => Promise.resolve('tok-1'),
    (line) => logs.push(line),
    () => child as unknown as ReturnType<RunnerSpawn>,
    '/app/node',
  );
  runner.useForks((session, tool) => (session === 's-1' ? [`/home/me/${tool}.jsonl`] : []));
  runner.start();
  const ask = (id: string, session: string, tool: string) =>
    child.stdout.write(`fork ${JSON.stringify({ id, session, tool })}\n`);
  ask('a', 's-1', 'codex');
  ask('b', 's-2', 'claude_code');
  ask('c', 's-1', 'other');
  child.stdout.write('fork x\n');
  await tick();
  const lines = child.written
    .join('')
    .split('\n')
    .filter((l) => l.startsWith('fork '));
  assert.deepEqual(lines, [
    'fork {"id":"a","paths":["/home/me/codex.jsonl"]}',
    'fork {"id":"b","paths":[]}',
    'fork {"id":"c","paths":[]}',
  ]);
  assert.deepEqual(logs, []);
  runner.stop();
});
