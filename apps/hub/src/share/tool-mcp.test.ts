import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ToolMcp } from './tool-mcp';

// 도구의 명령으로 넣고 뺀다 (F2). 명령은 테스트용으로 받은 인자를 적는 것을 쓴다
const posix = { skip: process.platform === 'win32' };
const home = () => mkdtempSync(join(tmpdir(), 'tool-mcp-'));

test('있는지는 두 도구의 설정에서 읽고, 있으면 다시 넣지 않고 없으면 빼지 않는다', async () => {
  const ran: string[] = [];
  const run = async (name: string, args: readonly string[]) => {
    ran.push([name, ...args].join(' '));
    return 'done' as const;
  };
  const at = home();
  const claude = new ToolMcp('claude_code', '/h/bin/moida-past', run, 'darwin', {}, at);
  const codex = new ToolMcp('codex', '/h/bin/moida-past', run, 'darwin', {}, at);
  await claude.remove();
  await codex.remove();
  assert.deepEqual(ran, []);
  await claude.install();
  await codex.install();
  assert.deepEqual(ran, [
    'claude mcp add -s user moida-past -- /h/bin/moida-past claude_code',
    'codex mcp add moida-past -- /h/bin/moida-past codex',
  ]);
  writeFileSync(join(at, '.claude.json'), '{"mcpServers":{"mine":{},"moida-past":{}}}');
  mkdirSync(join(at, '.codex'));
  writeFileSync(join(at, '.codex/config.toml'), 'model = "x"\n\n[mcp_servers.moida-past]\n');
  assert.deepEqual([claude.has(), codex.has()], [true, true]);
  ran.length = 0;
  await claude.install();
  await claude.remove();
  await codex.remove();
  assert.deepEqual(ran, ['claude mcp remove -s user moida-past', 'codex mcp remove moida-past']);
  const moved = { CLAUDE_CONFIG_DIR: join(at, 'x'), CODEX_HOME: join(at, 'y') };
  assert.equal(new ToolMcp('claude_code', '/b', run, 'darwin', moved, at).has(), false);
  assert.equal(new ToolMcp('codex', '/b', run, 'darwin', moved, at).has(), false);
  ran.length = 0;
  const bin = 'C:\\Users\\a b\\.moida\\bin\\moida-past.cmd';
  await new ToolMcp('codex', bin, run, 'win32', {}, home()).install();
  assert.deepEqual(ran, [`codex mcp add moida-past -- cmd.exe /d /c ${bin} codex`]);
});

test(
  'PATH가 짧아도 흔한 폴더의 명령을 찾고, 없으면 missing, 실패하면 마지막 줄을 까닭으로',
  posix,
  async () => {
    const at = home();
    const env = { PATH: '/usr/bin:/bin' };
    const dir = join(at, '.local/bin');
    mkdirSync(dir, { recursive: true });
    const log = join(at, 'log');
    writeFileSync(
      join(dir, 'moida-cli-x'),
      `#!/bin/sh\nprintf '%s|' "$@" > '${log}'\n[ "$1" = no ] && { echo 앞 >&2; echo 까닭 >&2; exit 1; }\nexit 0\n`,
    );
    chmodSync(join(dir, 'moida-cli-x'), 0o755);
    const run = ToolMcp.cli(process.platform, env, at);
    assert.equal(await run('moida-cli-none', ['mcp']), 'missing');
    assert.equal(await run('moida-cli-x', ['mcp', "a b'c"]), 'done');
    assert.equal(readFileSync(log, 'utf8'), "mcp|a b'c|");
    await assert.rejects(run('moida-cli-x', ['no']), /까닭$/);
  },
);
