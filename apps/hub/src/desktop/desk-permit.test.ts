import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HandError } from '../hands';
import { type DeskClient, DeskProcess } from './desk-client';
import { DeskPermit, type OsPerm } from './desk-permit';
import { DeskPolicy } from './desk-policy';

// macOS (H4b): OS 권한 카드와 macOS 앱 · 키 규칙. 진짜 Mac 조작은 그 컴퓨터에서 사람이 본다 (docs/허브.md 8j장)

class PermDesk implements DeskClient {
  calls: string[] = [];
  perm = { supported: true, accessibility: false, events: false, screen: false };
  async call(op: string): Promise<unknown> {
    this.calls.push(op);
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
