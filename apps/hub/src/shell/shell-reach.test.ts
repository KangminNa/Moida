import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { test } from 'node:test';
import type { Fencing } from './fence';
import { ShellGate } from './shell-gate';
import { placed } from './shell-spawn';

// 묻지 않는 명령이 권한 밖을 열거나 저장소의 파일을 격리 밖에서 돌리지 못한다 (docs/허브.md 8f장)

const ON: Fencing = {
  state: async () => ({ on: true, why: null }),
  wrap: async (argv, _cwd, env) => ({ argv, env, done: () => [] }),
};

function repo() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'hub-reach-')));
  const root = join(base, 'repo');
  mkdirSync(join(root, 'src'), { recursive: true });
  mkdirSync(join(base, 'keys'));
  writeFileSync(join(base, 'keys/one'), 'x');
  writeFileSync(join(root, 'a.txt'), 'x');
  writeFileSync(join(root, '.env'), 'x');
  execFileSync('git', ['init', '-q'], { cwd: root });
  const at = { allows: (to: string) => to === root || to.startsWith(root + sep), chat: 'c' };
  const gate = new ShellGate(ON, 'linux');
  const how = async (...argv: string[]) => (await gate.decide(argv, root, 'run', at)).how;
  return { base, root, how };
}

test('저장소의 .bin에 든 것은 이름이 echo · git이어도 그대로 돌리지 않는다', async () => {
  const { how } = repo();
  for (const name of ['echo', 'cat', 'curl', 'git', 'gh', 'ls'])
    assert.equal(await how(`node_modules/.bin/${name}`, 'a.txt'), 'ask', name);
  assert.equal(await how('node_modules/.bin/docker', 'ps'), 'fence');
  assert.equal(await how('node_modules/.bin/tsc', '--noEmit'), 'fence');
  assert.equal(await how('./gradlew', 'test'), 'fence');
});

test('보기 명령도 권한 밖 · 비밀 파일은 묻는다', async () => {
  const { base, how } = repo();
  assert.equal(await how('rg', 'x', 'src'), 'plain');
  assert.equal(await how('git', 'diff', 'HEAD~1', '--', 'a.txt'), 'fence');
  assert.equal(await how('git', 'log', 'a..b'), 'fence');
  assert.equal(await how('rg', '', '--hidden', join(base, 'keys')), 'ask');
  assert.equal(await how('git', 'diff', '/dev/null', join(base, 'keys/one')), 'ask');
  assert.equal(await how('git', '-C', 'src', 'diff', '../../keys/one'), 'ask');
  assert.equal(await how('git', 'diff', 'a.txt', '.env'), 'ask');
});

test('폴더 안의 링크가 밖을 가리키면 묻는다', { skip: process.platform === 'win32' }, async () => {
  const { base, root, how } = repo();
  symlinkSync(join(base, 'keys/one'), join(root, 'notes.txt'));
  symlinkSync(join(root, '.env'), join(root, 'plain.txt'));
  symlinkSync(join(root, 'a.txt'), join(root, 'b.txt'));
  assert.equal(await how('cat', 'b.txt'), 'plain');
  assert.equal(await how('cat', 'notes.txt'), 'ask');
  assert.equal(await how('head', '-5', 'plain.txt'), 'ask');
  assert.equal(await how('grep', 'x', 'notes.txt'), 'ask');
  // 찾을 글은 경로가 아니다
  assert.equal(await how('grep', '/tmp', 'a.txt'), 'plain');
});

test('Windows: 이름은 PATH에서 찾아 적는다. 지금 폴더의 git.exe를 띄우지 않는다', () => {
  const find = (name: string) =>
    name === 'git' ? { bin: 'C:\\Git\\git.exe', args: (a: readonly string[]) => [...a] } : null;
  const git = placed(['git', 'status'], 'win32', find);
  assert.equal(git?.bin, 'C:\\Git\\git.exe');
  assert.deepEqual(git?.args, ['status']);
  assert.equal(git?.env.NoDefaultCurrentDirectoryInExePath, '1');
  assert.equal(placed(['rg', 'x'], 'win32', find), null);
  assert.equal(placed(['git', 'status'], 'linux', find)?.bin, 'git');
});
