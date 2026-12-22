import assert from 'node:assert/strict';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, test } from 'node:test';
import type { Tool } from '@moida/transcript';
import { HookError, ToolHook } from './tool-hook';

// 도구의 설정에 훅 넣기 · 빼기 (F1): 사용자의 설정과 다른 훅은 그대로 남아야 한다
let home: string;
const BIN = '/home/me/.moida/bin/moida-context';
const hook = (tool: Tool, platform: NodeJS.Platform = 'linux', env = {}, bin = BIN) =>
  new ToolHook(tool, bin, platform, env, home);
const json = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const seed = (path: string, value: unknown) => {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, typeof value === 'string' ? value : JSON.stringify(value));
};

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'tool-hook-'));
});

test('넣고 빼면 사용자의 설정 · 훅이 그대로 남는다', () => {
  const file = join(home, '.claude/settings.json');
  const mine = {
    model: 'opus',
    permissions: { allow: ['Bash(ls)'] },
    hooks: {
      UserPromptSubmit: [{ matcher: '', hooks: [{ type: 'command', command: 'node news.mjs' }] }],
      Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }],
    },
  };
  seed(file, mine);
  const h = hook('claude_code');
  assert.equal(h.has(), false);
  h.install();
  h.install();
  assert.equal(h.has(), true);
  const got = json(file);
  assert.equal(got.model, 'opus');
  assert.deepEqual(got.hooks.Stop, mine.hooks.Stop);
  assert.deepEqual(got.hooks.UserPromptSubmit[0], mine.hooks.UserPromptSubmit[0]);
  assert.equal(got.hooks.UserPromptSubmit.length, 2, '두 번 넣어도 하나');
  const [ours] = got.hooks.UserPromptSubmit[1].hooks;
  assert.equal(ours.command, `'${BIN}' claude_code`);
  assert.equal(ours.timeout, 15);
  h.remove();
  assert.deepEqual(json(file), mine);
});

test('사용자가 우리 훅과 한 묶음에 둔 훅은 남긴다', () => {
  const file = join(home, '.codex/hooks.json');
  const h = hook('codex');
  h.install();
  const got = json(file);
  got.hooks.UserPromptSubmit[0].hooks.push({ type: 'command', command: 'mine' });
  seed(file, got);
  h.remove();
  assert.deepEqual(json(file).hooks.UserPromptSubmit[0].hooks, [
    { type: 'command', command: 'mine' },
  ]);
});

test('설정이 없으면 만들고, 빼면 빈 hooks를 남기지 않는다. 없는 파일은 빼며 만들지 않는다', () => {
  const file = join(home, '.codex/hooks.json');
  hook('codex').remove();
  assert.equal(existsSync(file), false);
  hook('codex').install();
  assert.deepEqual(Object.keys(json(file)), ['hooks'], 'Codex는 모르는 칸이 있으면 읽지 않는다');
  hook('codex').remove();
  assert.deepEqual(json(file), {});
});

test('읽을 수 없는 모양이면 건드리지 않는다', () => {
  const file = join(home, '.claude/settings.json');
  for (const bad of ['{ "model": ', '[]', '{"hooks":[]}', '{"hooks":{"UserPromptSubmit":{}}}']) {
    seed(file, bad);
    assert.throws(() => hook('claude_code').install(), HookError);
    assert.equal(readFileSync(file, 'utf8'), bad);
  }
});

test('CLAUDE_CONFIG_DIR · CODEX_HOME을 따르고, 링크로 둔 설정은 링크를 지킨다', () => {
  const dir = join(home, 'conf');
  assert.equal(
    hook('claude_code', 'linux', { CLAUDE_CONFIG_DIR: `${dir}, /b` }).file,
    join(dir, 'settings.json'),
  );
  assert.equal(hook('codex', 'linux', { CODEX_HOME: dir }).file, join(dir, 'hooks.json'));
  const real = join(home, 'dotfiles/settings.json');
  seed(real, { model: 'opus' });
  mkdirSync(join(home, '.claude'));
  symlinkSync(real, join(home, '.claude/settings.json'));
  hook('claude_code').install();
  assert.equal(lstatSync(join(home, '.claude/settings.json')).isSymbolicLink(), true);
  assert.equal(json(real).model, 'opus');
  assert.ok(json(real).hooks);
});

test('Windows: Claude Code는 셸 없이 cmd로, Codex는 따옴표로 싼 자리로', () => {
  const bin = 'C:\\Users\\A B\\.moida\\bin\\moida-context.cmd';
  const h = hook('claude_code', 'win32', {}, bin);
  h.install();
  const [ours] = json(h.file).hooks.UserPromptSubmit[0].hooks;
  assert.deepEqual([ours.command, ours.args], ['cmd.exe', ['/d', '/c', bin, 'claude_code']]);
  assert.equal(h.has(), true, 'args에 있어도 우리 것으로 안다');
  h.remove();
  assert.equal(h.has(), false);
  const c = hook('codex', 'win32', {}, bin);
  c.install();
  assert.equal(json(c.file).hooks.UserPromptSubmit[0].hooks[0].command, `"${bin}" codex`);
});
