import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { RunnerCli } from '../runner-cli';
import { installClaude } from './claude-install';
import { ClaudeTokenLogin } from './claude-token-login';

// 새 컴퓨터(CI의 macOS · Windows)에서 공식 설치 프로그램을 실제로 돌려 본다. 평소에는 건너뛴다
const off = process.env.MOIDA_SETUP_SMOKE !== '1';

test('공식 설치 프로그램으로 설치하면 앱이 찾는다', { skip: off, timeout: 300_000 }, async () => {
  assert.equal(RunnerCli.find('claude'), null, '설치 전에는 없다');
  assert.equal(await installClaude(new AbortController().signal), null);
  const cli = RunnerCli.find('claude');
  assert.ok(cli);
});

test('Windows: 터미널 창에서 setup-token을 돌린다 (빈칸이 든 폴더에서도)', {
  skip: off || process.platform !== 'win32',
  timeout: 60_000,
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'moida claude '));
  const file = join(dir, 'claude.cmd');
  const said = join(dir, 'said.txt');
  writeFileSync(file, `@echo off\r\n>"%~dp0said.txt" echo %1\r\nexit\r\n`);
  const cli = {
    file,
    bin: file,
    args: (a: readonly string[]) => [...a],
    pathFor: () => process.env.PATH ?? '',
  };
  assert.equal(await new ClaudeTokenLogin().openWindow(cli), true);
  for (let i = 0; i < 100 && !existsSync(said); i++) await new Promise((r) => setTimeout(r, 200));
  assert.match(readFileSync(said, 'utf8'), /setup-token/);
});
