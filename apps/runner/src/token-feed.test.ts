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
