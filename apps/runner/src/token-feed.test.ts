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
