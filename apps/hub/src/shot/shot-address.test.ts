import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HandError } from '../hands';
import { browserPlaces } from './browser-exe';
import { pageUrl, servedAt } from './shot-address';

// 찍을 주소는 그 개발 서버가 스스로 출력한 이 컴퓨터의 것만 (docs/허브.md 5d-3장)

test('개발 서버의 출력에서 주소를 읽는다', () => {
  const vite =
    '\x1b[32m  ➜\x1b[39m  \x1b[1mLocal\x1b[22m:   \x1b[36mhttp://localhost:\x1b[1m5173\x1b[22m/\x1b[39m\n  ➜  Network: http://192.168.0.7:5173/';
  assert.deepEqual(servedAt(vite), ['http://localhost:5173']);
  const next =
    'Port 3000 is in use, using 3001 instead\n- Local: http://localhost:3001\n- Network: http://0.0.0.0:3001';
  assert.deepEqual(servedAt(next), ['http://localhost:3001']);
  assert.deepEqual(servedAt('http://127.0.0.1:8000/a\nhttp://[::1]:9000'), [
    'http://127.0.0.1:8000',
    'http://[::1]:9000',
  ]);
  assert.deepEqual(servedAt('Server listening on port 4000'), ['http://localhost:4000']);
  assert.deepEqual(servedAt('Error: listen EADDRINUSE: port 4000'), []);
  assert.deepEqual(servedAt('https://example.com:3000 · http://localhost.evil.com:80'), []);
});

test('경로는 그 서버 안에서만', () => {
  const at = 'http://localhost:3000';
  assert.equal(pageUrl(at, '/login?a=1').href, 'http://localhost:3000/login?a=1');
  for (const path of ['login', '//evil.com/', '/\\evil.com', 'http://evil.com', ''])
    assert.throws(() => pageUrl(at, path), HandError, path);
});

test('Chrome을 먼저, 없으면 Edge를 찾는다', () => {
  const win = browserPlaces('win32', { ProgramFiles: 'C:\\PF', LOCALAPPDATA: 'C:\\L' }, 'C:\\me');
  assert.equal(win[0], 'C:\\PF\\Google\\Chrome\\Application\\chrome.exe');
  assert.ok(win.at(-1)?.endsWith('msedge.exe'));
  const mac = browserPlaces('darwin', { MOIDA_HUB_BROWSER: '/x' }, '/Users/me');
  assert.equal(mac[0], '/x');
  assert.ok(mac[1]?.startsWith('/Applications/Google Chrome.app/'));
});
