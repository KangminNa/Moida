import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { FoundCli } from '../runner-cli';
import { ClaudeTokenLogin } from './claude-token-login';

// 실제 가짜 터미널(script)에서 테스트용 claude로. macOS는 CI의 데스크톱 손가락 작업이 돌린다
const skip = process.platform === 'win32' ? 'Windows는 터미널 창을 연다' : false;
const TOKEN = `sk-ant-oat01-${'b'.repeat(40)}`;
const URL = 'https://claude.ai/oauth/authorize?code=true&state=xyz';

function fake(body: string): { cli: FoundCli; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), 'fake-claude-'));
  const file = join(dir, 'claude');
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
  return { dir, cli: { file, bin: file, args: (a) => [...a], pathFor: (p) => p ?? '' } };
}
const DONE = `echo "Your OAuth token (valid for 1 year):"; echo; echo "${TOKEN}"; echo; echo "Store this token securely."`;

test('터미널 안에서 돌고, 다른 자격 없이, 화면의 토큰만 꺼낸다', { skip }, async () => {
  const { cli, dir } = fake(
    `test -t 0 && test -t 1 || exit 7
env > "${'$'}(dirname "$0")/env"
echo "Use the URL below"; echo "${URL} "; echo
${DONE}`,
  );
  process.env.ANTHROPIC_API_KEY = 'other';
  const urls: string[] = [];
  try {
    const end = await new ClaudeTokenLogin(20_000).run(
      cli,
      (u) => urls.push(u),
      new AbortController().signal,
    );
    assert.deepEqual(end, { token: TOKEN, error: null });
  } finally {
    delete process.env.ANTHROPIC_API_KEY;
  }
  assert.deepEqual(urls, [URL]);
  assert.doesNotMatch(readFileSync(join(dir, 'env'), 'utf8'), /ANTHROPIC_API_KEY/);
});

test('브라우저가 준 코드를 쳐 넣는다', { skip }, async () => {
  const { cli } = fake(
    `echo "${URL} "; echo; read code; [ "$code" = good-code ] || exit 3; ${DONE}`,
  );
  const login = new ClaudeTokenLogin(20_000);
  const end = await login.run(cli, () => login.code('good-code'), new AbortController().signal);
  assert.equal(end.token, TOKEN);
});

test('명령이 실패하거나, 사람이 멈추거나, 시간이 지나면 끝난다', { skip }, async () => {
  const none = new AbortController().signal;
  const run = (body: string, ms: number, stop = none, onUrl = () => {}) =>
    new ClaudeTokenLogin(ms).run(fake(body).cli, onUrl, stop);
  assert.match((await run('exit 1', 20_000)).error ?? '', /주소를 받지 못했어요/);
  assert.match((await run(`echo "${URL} "; echo; exit 1`, 20_000)).error ?? '', /마치지 못했어요/);
  assert.match((await run('sleep 60', 700)).error ?? '', /5분/);
  const person = new AbortController();
  const end = await run(`echo "${URL} "; echo; sleep 60`, 20_000, person.signal, () =>
    person.abort(),
  );
  assert.deepEqual(end, { token: null, error: null });
});
