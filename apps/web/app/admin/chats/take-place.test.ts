import assert from 'node:assert/strict';
import { test } from 'node:test';
import { brings, canBring, codeNote, sameFolder, takeBody } from './take-place.ts';

const code = {
  hubId: 'h',
  folder: 'pay',
  branch: 'feat/pay' as string | null,
  repo: 'github.com/team/pay' as string | null,
  state: 'ready' as const,
  commits: 0,
  files: 0,
};
const folder = (path: string, same: boolean | null, granted: 'read' | 'write' = 'write') => ({
  path,
  name: path,
  granted,
  recentAt: null,
  same,
});
const folders = [folder('/ro', true, 'read'), folder('/pay', true), folder('/other', false)];
const none = { data: null, error: null, status: 409 };
const takeover = { chatId: 'c', turn: 2 };

test('같은 저장소의 쓸 수 있는 폴더를 먼저 고르고 그 폴더로 코드를 받는다', () => {
  assert.equal(sameFolder(folders), '/pay');
  assert.equal(sameFolder([folder('/x', null)]), null);
  assert.equal(brings(code, false, '/pay', folders), true);
  assert.equal(brings(code, false, '/typed', folders), true, '모르는 폴더는 앱이 견준다');
  assert.equal(brings(code, false, '/other', folders), false);
  assert.equal(brings(code, true, '/pay', folders), false, '이야기만');
  assert.equal(brings(code, false, null, folders), false);
  assert.deepEqual(takeBody(takeover, '/pay', true, code, none), {
    takeover,
    workDir: '/pay',
    copy: { from: 'feat/pay', fetch: true, repo: 'github.com/team/pay' },
  });
  assert.deepEqual(takeBody(takeover, '/pay', false, code, none), { takeover, workDir: '/pay' });
  assert.deepEqual(takeBody(takeover, null, false, null, none), { takeover });
});

test('올라가지 않았거나 모르면 받지 않고, 빠지는 것은 수로 알린다', () => {
  assert.equal(canBring({ ...code, state: 'none' }), false);
  assert.equal(canBring({ ...code, state: 'unknown', repo: null }), false);
  assert.equal(canBring(null), false);
  assert.match(codeNote({ ...code, state: 'part', commits: 2, files: 3 }), /커밋 2개 · 파일 3개가/);
  assert.match(codeNote({ ...code, state: 'part', files: 1 }), /않은 파일 1개가/);
  assert.match(codeNote({ ...code, state: 'unknown' }), /확인하지 못했어요/);
});
