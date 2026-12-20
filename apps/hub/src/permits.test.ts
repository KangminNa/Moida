import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Grant, Permits } from './permits';

const grant = (g: Partial<Grant> & Pick<Grant, 'hand'>): Grant => ({
  id: '0193e000-0000-7000-8000-000000000001',
  target: '',
  mode: 'read',
  localOff: false,
  ...g,
});

test('사이트 권한은 하위 도메인까지, 다른 호스트는 아니다', () => {
  const p = new Permits(false, [grant({ hand: 'browser', target: 'google.com', mode: 'write' })]);
  const scope = { hands: ['browser' as const] };
  assert.equal(p.deny(scope, 'browser', 'https://mail.google.com/x', 'write'), null);
  assert.equal(p.deny(scope, 'browser', 'google.com', 'read'), null);
  assert.equal(p.deny(scope, 'browser', 'https://evilgoogle.com', 'read'), 'no_grant');
  assert.equal(p.deny(scope, 'browser', null, 'read'), 'no_grant');
});

test('읽기 권한으로는 쓰지 못한다', () => {
  const p = new Permits(false, [grant({ hand: 'files', target: '/Users/me/docs' })]);
  const scope = { hands: ['files' as const] };
  assert.equal(p.deny(scope, 'files', '/Users/me/docs/a.txt', 'read'), null);
  assert.equal(p.deny(scope, 'files', '/Users/me/docs/a.txt', 'write'), 'no_grant');
});

test('폴더는 그 아래까지, .. 로 나가지 못한다', () => {
  const p = new Permits(false, [grant({ hand: 'files', target: '/Users/me/docs' })]);
  const scope = { hands: ['files' as const] };
  assert.equal(p.deny(scope, 'files', '/Users/me/docs', 'read'), null);
  assert.equal(p.deny(scope, 'files', '/Users/me/docs2/a', 'read'), 'no_grant');
  assert.equal(p.deny(scope, 'files', '/Users/me/docs/../.ssh/id', 'read'), 'no_grant');
});

test('앱은 대소문자 없이 같은 이름', () => {
  const p = new Permits(false, [grant({ hand: 'desktop', target: 'Notes' })]);
  const scope = { hands: ['desktop' as const] };
  assert.equal(p.deny(scope, 'desktop', 'notes', 'read'), null);
  assert.equal(p.deny(scope, 'desktop', 'Notes Helper', 'read'), 'no_grant');
});

test('빈 대상은 그 손 전체, 끈 권한은 없는 것', () => {
  const scope = { hands: ['shell' as const] };
  assert.equal(
    new Permits(false, [grant({ hand: 'shell' })]).deny(scope, 'shell', null, 'read'),
    null,
  );
  const off = new Permits(false, [grant({ hand: 'shell', localOff: true })]);
  assert.equal(off.deny(scope, 'shell', '/tmp', 'read'), 'no_grant');
});

test('스크립트의 범위 밖은 권한이 있어도 막는다', () => {
  const p = new Permits(false, [grant({ hand: 'browser' }), grant({ hand: 'files' })]);
  const scope = { hands: ['browser' as const], sites: ['mail.google.com'] };
  assert.equal(p.deny(scope, 'browser', 'https://mail.google.com', 'read'), null);
  assert.equal(p.deny(scope, 'browser', 'https://bank.example.com', 'read'), 'out_of_scope');
  assert.equal(p.deny(scope, 'files', '/tmp', 'read'), 'out_of_scope');
});

test('멈춰 있으면 무엇도 못 한다', () => {
  const p = new Permits(true, [grant({ hand: 'browser' })]);
  assert.equal(p.deny({ hands: ['browser'] }, 'browser', 'a.com', 'read'), 'paused');
  assert.equal(Permits.none().deny({ hands: ['browser'] }, 'browser', 'a.com', 'read'), 'paused');
});

test('작업 폴더의 쓰기 권한 (L1): 켜 둔 파일 쓰기 권한의 폴더만, 멈춰 있으면 없다', () => {
  const grants: Grant[] = [
    { id: 'a', hand: 'files', target: '/Users/me/code', mode: 'write', localOff: false },
    { id: 'b', hand: 'files', target: '/Users/me/docs', mode: 'read', localOff: false },
    { id: 'c', hand: 'files', target: '/Users/me/off', mode: 'write', localOff: true },
    { id: 'd', hand: 'shell', target: '', mode: 'write', localOff: false },
  ];
  assert.deepEqual(Permits.writableFolders(false, grants), ['/Users/me/code']);
  assert.deepEqual(Permits.writableFolders(true, grants), []);
});
