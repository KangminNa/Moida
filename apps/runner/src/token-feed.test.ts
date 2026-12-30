import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { TokenFeed } from './token-feed';

test('첫 토큰을 기다렸다가 바뀐 토큰을 이어 받는다. 다른 줄은 버린다', async () => {
  const input = new PassThrough();
  const waiting = TokenFeed.read(input);
  input.write('hello\n');
  input.write('token a1\n');
  const feed = await waiting;
  assert.ok(feed);
  assert.equal(feed.current, 'a1');
  input.write('token b2\n');
  input.write('token \n');
  await new Promise((r) => setImmediate(r));
  assert.equal(feed.current, 'b2');
});

test('토큰 없이 입력이 닫히면 null', async () => {
  const input = new PassThrough();
  const waiting = TokenFeed.read(input);
  input.end('nothing\n');
  assert.equal(await waiting, null);
});

test('앱의 로컬 MCP 줄 (M3): 이 컴퓨터 주소 · 비밀만 받고, 일마다 x-pc를 그 일 id로 만든다', async () => {
  const input = new PassThrough();
  const waiting = TokenFeed.read(input);
  const secret = 'a'.repeat(43);
  input.write(`local http://127.0.0.1:41234/mcp ${secret}\n`);
  input.write('token t1\n');
  const feed = await waiting;
  assert.ok(feed);
  const pc = feed.pcFor('task-1');
  assert.equal(pc?.server, 'x-pc');
  assert.equal(pc?.url, 'http://127.0.0.1:41234/mcp');
  assert.deepEqual(pc?.headers, { Authorization: `Bearer ${secret}`, 'X-Moida-Task': 'task-1' });
  assert.ok(pc?.secrets.includes(`Bearer ${secret}`), '비밀은 로그에서 지운다');
  assert.equal(TokenFeed.localOf(`local http://evil.example:1/mcp ${secret}`), null);
  assert.equal(TokenFeed.localOf('local http://127.0.0.1:1/mcp short'), null);
});

test('터미널 세션의 파일을 앱에 묻고 같은 번호의 답을 듣는다. 없으면 빈 목록', async () => {
  const input = new PassThrough();
  const waiting = TokenFeed.read(input);
  input.write('token t1\n');
  const feed = await waiting;
  assert.ok(feed);
  const asked: { id: string; session: string; tool: string }[] = [];
  const ask = (session: string) =>
    feed.forkFiles(session, 'codex', (line) => asked.push(JSON.parse(line.replace(/^fork /, ''))));
  const [one, two] = [ask('s-1'), ask('s-2')];
  assert.deepEqual(
    asked.map((a) => [a.session, a.tool]),
    [
      ['s-1', 'codex'],
      ['s-2', 'codex'],
    ],
  );
  input.write('fork 깨진 줄\n');
  input.write(`fork ${JSON.stringify({ id: asked[1]?.id, paths: [] })}\n`);
  input.write(
    `fork ${JSON.stringify({ id: asked[0]?.id, paths: ['/me/b.jsonl', 3, '/me/a.jsonl'] })}\n`,
  );
  assert.deepEqual(await Promise.all([one, two]), [['/me/b.jsonl', '/me/a.jsonl'], []]);
});

test('작업 폴더 권한 줄 (L1): 쓰기 권한 폴더 안의 있는 폴더만, 다른 모양은 버린다', async () => {
  const { mkdtempSync, mkdirSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const home = mkdtempSync(join(tmpdir(), 'moida-folders-'));
  mkdirSync(join(home, 'code', 'app'), { recursive: true });
  const input = new PassThrough();
  const waiting = TokenFeed.read(input);
  input.write('token t1\n');
  const feed = await waiting;
  assert.ok(feed);
  assert.equal(feed.folderOk(join(home, 'code', 'app')), false, '줄이 오기 전에는 막는다');
  input.write(`folders ${JSON.stringify([`${join(home, 'code')}/`])}\n`);
  await new Promise((r) => setImmediate(r));
  assert.equal(feed.folderOk(join(home, 'code', 'app')), true);
  assert.equal(feed.folderOk(join(home, 'code', 'none')), false, '없는 폴더');
  assert.equal(feed.folderOk(`${join(home, 'code')}-x`), false, '이름이 이어진 다른 폴더');
  input.write('folders [1]\n');
  await new Promise((r) => setImmediate(r));
  assert.equal(feed.folderOk(join(home, 'code', 'app')), true, '틀린 줄은 앞 값을 지우지 않는다');
  input.write('folders []\n');
  await new Promise((r) => setImmediate(r));
  assert.equal(feed.folderOk(join(home, 'code', 'app')), false, '권한을 거두면 막는다');
  assert.ok(TokenFeed.covers(['C:/Users/Me'], 'c:\\users\\me\\code'), 'Windows 경로');
  assert.ok(TokenFeed.covers([''], '/anything'), '빈 글자는 모든 폴더');
});

test('지난 세션 붙이기의 부탁 줄 (F1): 듣기 전에 온 것도 차례로 준다', async () => {
  const input = new PassThrough();
  const waiting = TokenFeed.read(input);
  input.write('context {"id":"a"}\n');
  input.write('token t1\n');
  const feed = await waiting;
  assert.ok(feed);
  const heard: string[] = [];
  feed.onContext((body) => heard.push(body));
  input.write('context {"id":"b"}\n');
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(heard, ['{"id":"a"}', '{"id":"b"}']);
});
