import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NO_PLACE, placeBody, placeNote, placeWaiting } from './work-place.ts';

const repo = {
  path: '/code/app',
  git: true,
  reason: null as string | null,
  branch: 'main',
  branches: ['main', 'dev'],
  changed: 3,
  same: null,
};
const ok = { data: repo, error: null, status: 200 };
const waiting = { data: null, error: null, status: null };
const place = { ...NO_PLACE, workDir: '/code/app' };

test('git 폴더는 사본이 기본, 원본을 고르면 폴더만 보낸다', () => {
  assert.deepEqual(placeBody(place, ok), { workDir: '/code/app', copy: {} });
  assert.deepEqual(placeBody({ ...place, from: 'dev' }, ok).copy, { from: 'dev' });
  assert.deepEqual(placeBody({ ...place, copy: false }, ok), { workDir: '/code/app' });
  assert.deepEqual(placeBody(NO_PLACE, waiting), {});
  assert.match(placeNote(place, ok) ?? '', /커밋하지 않은 파일 3개/);
});

test('사본을 만들 수 없으면 까닭을 알리고 원본에서, 보는 동안은 기다린다', () => {
  const plain = { ...ok, data: { ...repo, git: false, reason: 'not_a_repo' } };
  assert.deepEqual(placeBody(place, plain), { workDir: '/code/app' });
  assert.match(placeNote(place, plain) ?? '', /git 저장소가 아니라서/);
  const off = { data: null, error: '연결되지 않은 컴퓨터예요', status: 409 };
  assert.match(placeNote(place, off) ?? '', /꺼진 컴퓨터/);
  assert.equal(placeWaiting(place, waiting), true);
  assert.equal(placeWaiting(place, off), false);
  assert.equal(placeWaiting(NO_PLACE, waiting), false);
});
