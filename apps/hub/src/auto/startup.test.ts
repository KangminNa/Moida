import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { Startup } from './startup';

const home = mkdtempSync(join(tmpdir(), 'moida-startup-'));
after(() => rmSync(home, { recursive: true, force: true }));
const never = () => Promise.reject(new Error('부르면 안 된다'));

test('macOS: 로그인할 때 켤 앱을 적고 지운다', async () => {
  const exe = '/Applications/Moida & 친구.app/Contents/MacOS/moida-hub';
  const s = new Startup(exe, () => {}, 'darwin', home, never);
  await s.look();
  assert.deepEqual(s.view(), { on: false, can: true, error: null });
  await s.set(true);
  assert.equal(s.view().on, true);
  const file = join(home, 'Library', 'LaunchAgents', 'kr.ai.moida.hub.startup.plist');
  const body = readFileSync(file, 'utf8');
  assert.ok(body.includes('<string>/Applications/Moida &amp; 친구.app</string>'), body);
  await s.set(false);
  assert.deepEqual([s.view().on, existsSync(file)], [false, false]);
});

test('Windows: 이 로그인의 Run에 따옴표로 묶어 적고 지운다', async () => {
  let value: string | null = null;
  const run = async (_: string, [verb, ...rest]: readonly string[]) => {
    if (verb === 'add') value = rest[rest.indexOf('/d') + 1] ?? null;
    if (verb === 'delete') value = null;
    if (verb === 'query' && value === null) throw new Error('없음');
  };
  const s = new Startup('C:\\Program Files\\Moida\\hub.exe', () => {}, 'win32', home, run);
  await s.set(true);
  assert.deepEqual([value, s.view().on], ['"C:\\Program Files\\Moida\\hub.exe"', true]);
  await s.set(false);
  await s.set(false);
  assert.deepEqual([value, s.view()], [null, { on: false, can: true, error: null }]);
});

test('컴퓨터가 막으면 까닭을 보이고 켜졌다고 하지 않는다', async () => {
  const s = new Startup('C:\\hub.exe', () => {}, 'win32', home, never);
  await s.set(true);
  assert.equal(s.view().on, false);
  assert.match(s.view().error ?? '', /바꾸지 못했어요/);
});

test('설치하지 않고 연 앱 · Linux · 개발 실행에는 스위치가 없다', () => {
  const can = (exe: string | undefined, os: NodeJS.Platform) =>
    new Startup(exe, () => {}, os, home, never).view().can;
  assert.equal(can(undefined, 'darwin'), false);
  assert.equal(can('/Volumes/Moida/Moida.app/Contents/MacOS/hub', 'darwin'), false);
  assert.equal(can('/private/AppTranslocation/X/d/Moida.app/Contents/MacOS/hub', 'darwin'), false);
  assert.equal(can('/usr/bin/hub', 'linux'), false);
});
