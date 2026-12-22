import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { HookFiles } from './hook-files';
import { type ContextAsk, ShareWindow } from './share-window';

// 훅 스크립트 ↔ 앱의 창구 (F1): 도구가 부르는 그대로 실행 파일을 돌려 본다. 무엇이 잘못돼도 0으로 끝나고 아무것도 찍지 않는다
const SCRIPT = join(__dirname, '../../hooks/moida-context.mjs');
const posix = { skip: process.platform === 'win32' };
let home: string;
let files: HookFiles;
let window: ShareWindow;
let asked: ContextAsk[];
let answer: () => Promise<string>;

beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), "share 창'구-"));
  files = new HookFiles(home, SCRIPT);
  files.write();
  asked = [];
  answer = async () => '지난 글\n둘째 줄';
  window = new ShareWindow(
    join(home, 'share-window.json'),
    (a) => {
      asked.push(a);
      return answer();
    },
    async () => ({ text: '', isError: false }),
  );
  await window.open();
});
afterEach(() => window.close());

const INPUT = {
  session_id: 'abc-1',
  transcript_path: '/tmp/abc-1.jsonl',
  cwd: '/srv/app',
  hook_event_name: 'UserPromptSubmit',
  prompt: '소식지 지금도 해?',
};

function run(input: unknown, env: NodeJS.ProcessEnv = {}): Promise<{ out: string; code: number }> {
  return new Promise((resolve) => {
    const { CLAUDE_CODE_ENTRYPOINT: _drop, ...rest } = process.env;
    const child = spawn(files.bin, ['claude_code'], { env: { ...rest, ...env } });
    let out = '';
    child.stdout.on('data', (c) => {
      out += c;
    });
    child.stderr.on('data', (c) => {
      out += c;
    });
    child.on('close', (code) => resolve({ out, code: code ?? -1 }));
    child.stdin.on('error', () => {});
    child.stdin.end(typeof input === 'string' ? input : JSON.stringify(input));
  });
}

test('훅이 창구에 물어 받은 글을 두 도구가 읽는 모양으로 찍는다', posix, async () => {
  const got = await run(INPUT);
  assert.equal(got.code, 0);
  assert.deepEqual(JSON.parse(got.out), {
    hookSpecificOutput: {
      hookEventName: 'UserPromptSubmit',
      additionalContext: '지난 글\n둘째 줄',
    },
  });
  assert.deepEqual(asked, [
    {
      tool: 'claude_code',
      sessionId: 'abc-1',
      transcript: '/tmp/abc-1.jsonl',
      cwd: '/srv/app',
      prompt: '소식지 지금도 해?',
    },
  ]);
});

test(
  '붙일 것이 없거나 틀린 입력 · 하위 에이전트 · 스크립트로 부른 것은 조용히 끝난다',
  posix,
  async () => {
    const quiet = { out: '', code: 0 };
    answer = async () => '';
    assert.deepEqual(await run(INPUT), quiet);
    answer = async () => {
      throw new Error('고장');
    };
    assert.deepEqual(await run(INPUT), quiet);
    asked.length = 0;
    answer = async () => '글';
    assert.deepEqual(await run('{'), quiet);
    assert.deepEqual(await run({ ...INPUT, agent_id: 'sub' }), quiet);
    assert.deepEqual(await run(INPUT, { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' }), quiet);
    assert.equal(asked.length, 0);
  },
);

test('앱이 꺼졌거나 지워졌으면 바로 조용히 끝난다', posix, async () => {
  const quiet = { out: '', code: 0 };
  const info = readFileSync(join(home, 'share-window.json'), 'utf8');
  window.close();
  assert.equal(existsSync(join(home, 'share-window.json')), false);
  const at = Date.now();
  assert.deepEqual(await run(INPUT), quiet, '자리 파일이 없음');
  writeFileSync(join(home, 'share-window.json'), info);
  assert.deepEqual(await run(INPUT), quiet, '갑자기 꺼져 파일만 남음');
  assert.ok(Date.now() - at < 5000);
  new HookFiles(home, SCRIPT, process.platform, '/없는/node').write();
  assert.deepEqual(await run(INPUT), quiet, '앱을 지움');
});

test('창구는 비밀이 맞는 이 컴퓨터의 부탁만 받는다', async () => {
  const path = join(home, 'share-window.json');
  if (process.platform !== 'win32') assert.equal(statSync(path).mode & 0o777, 0o600);
  const { url, secret } = JSON.parse(readFileSync(path, 'utf8'));
  const body = JSON.stringify({ ...INPUT, tool: 'codex' });
  const post = (headers: Record<string, string>, at = url, data = body) =>
    fetch(at, { method: 'POST', headers, body: data }).then((r) => r.status);
  const auth = { authorization: `Bearer ${secret}` };
  assert.equal(await post(auth), 200);
  assert.equal(await post({}), 401);
  assert.equal(await post({ authorization: 'Bearer x' }), 401);
  assert.equal(await post({ ...auth, origin: 'https://evil.example' }), 403);
  assert.equal(await post(auth, url.replace('/context', '/mcp')), 404);
  assert.equal(await post(auth, url, '{}'), 400);
  assert.equal(await post(auth, url, JSON.stringify({ ...INPUT, tool: 'cursor' })), 400);
  assert.equal(await post(auth, url, JSON.stringify({ ...INPUT, session_id: '../x' })), 400);
});

test('Windows의 실행 파일은 한글 계정 이름을 글로 적지 않는다', () => {
  const env = { LOCALAPPDATA: 'C:\\Users\\홍길동\\AppData\\Local' };
  const node = 'C:\\Users\\홍길동\\AppData\\Local\\Moida\\moida-hub-node.exe';
  const win = new HookFiles(home, SCRIPT, 'win32', node, env);
  win.write();
  const text = readFileSync(win.bin, 'utf8');
  assert.match(text, /if exist "%LOCALAPPDATA%\\Moida\\moida-hub-node\.exe"/);
  assert.match(text, /"%~dp0moida-context\.mjs" %1/);
  assert.equal(/[^\x20-\x7e\r\n]/.test(text), false);
  win.remove();
  assert.equal(existsSync(win.bin), false);
});
