import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { RunnerCli } from '../runner-cli';
import { ClaudeTokenLogin } from './claude-token-login';
import { installCli } from './cli-install';
import { CodexLogin, type CodexPrompt } from './codex-login';

// 새 컴퓨터(CI의 macOS · Windows)에서 공식 설치 프로그램을 실제로 돌려 본다. 평소에는 건너뛴다
const off = process.env.MOIDA_SETUP_SMOKE !== '1';

for (const ai of ['claude', 'codex'] as const)
  test(`공식 설치 프로그램으로 설치하면 앱이 찾는다 (${ai})`, {
    skip: off,
    timeout: 300_000,
  }, async () => {
    assert.equal(RunnerCli.find(ai), null, '설치 전에는 없다');
    assert.equal(await installCli(ai, new AbortController().signal), null);
    assert.ok(RunnerCli.find(ai));
  });

test('방금 설치한 Codex의 로그인 명령에서 주소를 읽고 멈춘다', {
  skip: off,
  timeout: 90_000,
}, async () => {
  const cli = RunnerCli.find('codex');
  assert.ok(cli);
  const stop = new AbortController();
  const prompts: CodexPrompt[] = [];
  const end = await new CodexLogin(60_000).run(
    cli,
    (prompt) => {
      prompts.push(prompt);
      stop.abort();
    },
    () => assert.fail('로그인하지 않았다'),
    stop.signal,
  );
  assert.deepEqual(end, { auth: null, answered: false, error: null });
  assert.match(prompts[0]?.url ?? '', /^https:\/\/auth\.openai\.com\/oauth\/authorize\?/);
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
