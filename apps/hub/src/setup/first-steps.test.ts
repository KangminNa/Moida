import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import type { HubStatus } from '../hub-status';
import { FirstSteps } from './first-steps';
import { pickCommand } from './folder-pick';

// 처음 준비의 세 단계: 새로 로그인하면 열리고, 허락은 서버가 켠 권한이 와야 끝난다

function make(
  t: TestContext,
  over: { picked?: string | null; answers?: boolean; shell?: boolean } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), 'moida-first-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const given: string[] = [];
  const busy: boolean[] = [];
  let grants: { id: string; hand: string }[] = [{ id: 'old', hand: 'files' }];
  const open = (): FirstSteps =>
    new FirstSteps(join(dir, 'first.json'), {
      status: () => ({ grants }) as unknown as HubStatus,
      give: (hand, target) => {
        given.push(`${hand}:${target}`);
        if (hand === 'shell' && over.shell === false) return;
        if (over.answers !== false) grants = [...grants, { id: `g${given.length}`, hand }];
      },
      show: () => busy.push(steps.view().busy),
      found: (tool) => tool === 'codex',
      pick: async () => (over.picked === undefined ? '/Users/me/code' : over.picked),
      waitMs: 20,
    });
  let steps = open();
  return {
    given,
    busy,
    get steps() {
      return steps;
    },
    again: () => {
      steps = open();
    },
  };
}

test('쓰던 앱에서는 열지 않고, 새로 로그인하면 시작하기를 누를 때까지 앱을 껐다 켜도 열려 있다', async (t) => {
  const m = make(t);
  assert.deepEqual(m.steps.view(), { open: false, busy: false, tools: [], error: null });
  m.steps.begin();
  m.again();
  assert.deepEqual(m.steps.view().tools, ['codex']);
  assert.equal(m.steps.view().open, true);
  await m.steps.step({ do: 'done' });
  m.again();
  assert.equal(m.steps.view().open, false);
});

test('화면은 전체를, 파일과 명령 실행은 고른 폴더만 준다', async (t) => {
  const m = make(t);
  await m.steps.step({ do: 'desktop' });
  await m.steps.step({ do: 'folder' });
  assert.deepEqual(m.given, ['desktop:', 'files:/Users/me/code', 'shell:/Users/me/code']);
  assert.deepEqual(m.busy, [true, false, true, false]);
  assert.equal(m.steps.view().error, null);
});

test('폴더를 고르지 않으면 아무것도 주지 않는다. 다른 단계의 것도 건드리지 않는다', async (t) => {
  const m = make(t, { picked: null });
  await m.steps.step({ do: 'folder' });
  await m.steps.step({ do: 'login' });
  assert.deepEqual(m.given, []);
  assert.deepEqual([m.steps.view().busy, m.steps.view().error], [false, null]);
});

test('서버가 켜지 않으면 웹에서 하라고 알린다 (옛 서버 · 끊긴 연결)', async (t) => {
  const m = make(t, { answers: false });
  await m.steps.step({ do: 'folder' });
  assert.match(m.steps.view().error ?? '', /웹에서/);
});

test('폴더 고르기 창은 운영체제의 것을 연다', () => {
  assert.equal(pickCommand('darwin')[0], '/usr/bin/osascript');
  assert.match(pickCommand('win32')[1].join(' '), /FolderBrowserDialog/);
  assert.equal(pickCommand('linux')[0], 'zenity');
});

test('폴더 고르기 명령이 문법에 맞다 (창은 열지 않는다)', {
  skip: process.platform === 'linux' && 'macOS · Windows에서만',
}, () => {
  const [, args] = pickCommand(process.platform);
  const out =
    process.platform === 'darwin'
      ? spawnSync('/usr/bin/osacompile', ['-o', join(tmpdir(), 'moida-pick.scpt'), ...args])
      : spawnSync('powershell.exe', [
          '-NoProfile',
          '-Command',
          `$null = [ScriptBlock]::Create(@'\n${args.at(-1)}\n'@)`,
        ]);
  assert.equal(out.status, 0, String(out.stderr));
});

test('명령 실행을 받지 않는 옛 서버면 파일만 허용됐다고 알린다', async (t) => {
  const m = make(t, { shell: false });
  await m.steps.step({ do: 'folder' });
  assert.match(m.steps.view().error ?? '', /파일만 허용했어요/);
});
