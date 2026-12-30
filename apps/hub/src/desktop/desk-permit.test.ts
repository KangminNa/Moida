import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { HandError } from '../hands';
import { type DeskClient, DeskProcess } from './desk-client';
import { DeskPermit, type OsPerm } from './desk-permit';
import { DeskPolicy } from './desk-policy';

// macOS (H4b): OS 권한 카드와 macOS 앱 · 키 규칙. 진짜 Mac 조작은 그 컴퓨터에서 사람이 본다 (docs/허브.md 8j장)

class PermDesk implements DeskClient {
  calls: string[] = [];
  perm = { supported: true, accessibility: false, events: false, screen: false };
  async call(op: string, args?: { only?: string }): Promise<unknown> {
    this.calls.push(args?.only ? `${op}:${args.only}` : op);
    if (op === 'perm_ask') this.perm = { ...this.perm, accessibility: true, events: true };
    return { ...this.perm };
  }
  closed = 0;
  close(): void {
    this.closed++;
  }
}

test('DeskPermit: 지금 모습만 읽어 알리고, 묻는 창은 ask에서만', async () => {
  const desk = new PermDesk();
  const shown: OsPerm[] = [];
  const permit = new DeskPermit(desk, (p) => shown.push(p));
  const first = await permit.check();
  assert.deepEqual(first, { accessibility: false, events: false, screen: false });
  assert.deepEqual(desk.calls, ['perm']);
  await permit.ask();
  assert.deepEqual(desk.calls, ['perm', 'perm_ask', 'perm']);
  assert.equal(shown.at(-1)?.accessibility, true);
  assert.equal(shown.at(-1)?.screen, false);
  // 꺼진 것이 있는 동안 읽을 때마다 손가락을 새로 띄운다 (뜬 뒤에 켠 권한은 새 프로세스만 본다)
  assert.equal(desk.closed, 1);
  desk.perm = { supported: true, accessibility: true, events: true, screen: true };
  await permit.check();
  assert.equal(desk.closed, 2);
  await permit.check();
  assert.equal(desk.closed, 2);
  permit.stop();
});

test('DeskPermit: 새 판을 처음 켤 때 한 번만, 꺼진 것의 옛 기록을 지운다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'perm-'));
  const path = join(dir, 'home', 'hub-perm.json');
  const ran: string[] = [];
  const run = async (file: string, args: readonly string[]) => {
    ran.push([file, ...args].join(' '));
  };
  const start = async (version: string, perm: Partial<PermDesk['perm']>) => {
    const desk = new PermDesk();
    desk.perm = { ...desk.perm, ...perm };
    const permit = new DeskPermit(desk, () => {}, { path, version }, run);
    await permit.check();
    await permit.check();
    permit.stop();
    return ran.splice(0);
  };
  const reset = (s: string) => `tccutil reset ${s} kr.ai.moida.hub`;
  try {
    assert.deepEqual(await start('0.1.41', { accessibility: true, events: true }), [
      reset('ScreenCapture'),
    ]);
    // 같은 판은 다시 지우지 않는다: 방금 켠 것이 앱을 다시 열어야 보일 수 있다
    assert.deepEqual(await start('0.1.41', {}), []);
    assert.deepEqual(await start('0.1.42', {}), [
      reset('Accessibility'),
      reset('PostEvent'),
      reset('ScreenCapture'),
    ]);
    // 다 켜져 있으면 건드리지 않는다
    assert.deepEqual(
      await start('0.1.43', { accessibility: true, events: true, screen: true }),
      [],
    );
    assert.deepEqual(await start('0.1.43', {}), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('DeskPermit: 설정 열기는 먼저 그 권한만 물어 목록에 앱을 올린다', async () => {
  const desk = new PermDesk();
  const ran: string[] = [];
  const permit = new DeskPermit(
    desk,
    () => {},
    null,
    async (file, args) => {
      ran.push(`${file} ${args[0]?.split('?')[1]}`);
    },
  );
  await permit.open('screen');
  assert.deepEqual(desk.calls, ['perm_ask:screen']);
  assert.deepEqual(ran, ['open Privacy_ScreenCapture']);
});

test('DeskPermit.read: Windows(supported만) · 모양이 틀리면 null', () => {
  assert.deepEqual(DeskPermit.read({ supported: true }), {
    accessibility: false,
    events: false,
    screen: false,
  });
  assert.equal(DeskPermit.read(null), null);
  assert.equal(DeskPermit.read({ supported: false }), null);
  assert.deepEqual(
    DeskPermit.read({ supported: true, accessibility: true, events: 1, screen: true }),
    {
      accessibility: true,
      events: false,
      screen: true,
    },
  );
});

test('macOS 앱 이름 · 막는 앱 · cmd 지우기 조합', () => {
  assert.equal(DeskPolicy.app('Notes.app'), 'Notes');
  assert.equal(DeskPolicy.app('Microsoft Word'), 'Microsoft Word');
  assert.equal(DeskPolicy.app('/Applications/Notes.app'), null);
  for (const app of ['Terminal', 'iTerm2', 'System Settings', 'Keychain Access', 'Moida Hub'])
    assert.equal(DeskPolicy.blocked(app), true, app);
  assert.equal(DeskPolicy.blocked('notes'), false);
  // 브라우저는 막지 않는다 (H4f)
  for (const app of ['Google Chrome', 'Safari'])
    assert.deepEqual([DeskPolicy.blocked(app), DeskPolicy.browser(app)], [false, true], app);
  assert.equal(DeskPolicy.riskyKey('cmd+backspace'), true);
  assert.equal(DeskPolicy.riskyKey('cmd+delete'), true);
  assert.equal(DeskPolicy.riskyKey('cmd+s'), false);
});

test('DeskProcess.error: os_permission은 그대로 넘긴다', () => {
  const e = DeskProcess.error('os_permission', '손쉬운 사용 권한이 없어요');
  assert.ok(e instanceof HandError);
  assert.equal(e.code, 'os_permission');
});
