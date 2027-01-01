import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as nap } from 'node:timers/promises';
import { PageTab } from '../page/page-tab';
import { PageWire } from '../page/page-wire';
import { DeskProcess } from './desk-client';

// 화면을 정말로 잠그고 (docs/허브.md 8r장): 손가락이 잠긴 것을 알고, 이미 이어진 Chrome은 잠긴 동안에도 눌리고 써지는가.
// 잠근 화면은 풀 수 없어 다른 진짜 창 시험이 모두 끝난 뒤에 따로 돈다. MOIDA_LOCK_SMOKE=1 일 때만 (CI의 Windows · macOS)

const WIN = process.platform === 'win32';
const EXE = WIN
  ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
  : '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PAGE = `<!doctype html><meta charset="utf-8"><title>LOCK</title><style>button,input{font-size:30px;display:block}</style>
<button id="b">BTN</button><input id="t"><script>window.c=0;b.onclick=()=>c++</script>`;

function lock(): void {
  if (WIN) execFileSync('rundll32.exe', ['user32.dll,LockWorkStation']);
  else
    execFileSync('/usr/bin/python3', [
      '-I',
      '-c',
      "import ctypes; ctypes.CDLL('/System/Library/PrivateFrameworks/login.framework/Versions/Current/login').SACLockScreenImmediate()",
    ]);
}

async function until(what: string, ok: () => Promise<boolean>): Promise<void> {
  for (let i = 0; i < 60; i++) {
    if (await ok()) return;
    await nap(500);
  }
  assert.fail(`30초 안에 되지 않았어요: ${what}`);
}

test('화면을 잠그면 잠긴 것을 알고, 이어진 Chrome은 그대로 눌리고 써진다', {
  skip: process.env.MOIDA_LOCK_SMOKE !== '1',
  timeout: 180_000,
}, async (t) => {
  const site = createServer((_, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(PAGE);
  });
  await new Promise<void>((done) => site.listen(0, '127.0.0.1', done));
  t.after(() => site.close());
  const url = `http://127.0.0.1:${(site.address() as AddressInfo).port}/`;
  const home = mkdtempSync(join(tmpdir(), 'moida-lock-'));
  const flags = ['--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0'];
  if (WIN) flags.push('--do-not-de-elevate');
  const chrome = spawn(EXE, [...flags, `--user-data-dir=${home}`, url], { stdio: 'ignore' });
  t.after(() => chrome.kill());
  const door = join(home, 'DevToolsActivePort');
  await until('Chrome 켜기', async () => existsSync(door));
  const [port, path] = readFileSync(door, 'utf8').split('\n');
  const wire = await PageWire.open(`ws://127.0.0.1:${port}${path}`, 5000, () => {});
  assert.ok(wire, 'Chrome에 붙지 못했어요');
  t.after(() => wire.close());
  const exe = DeskProcess.find();
  assert.ok(exe, 'moida-desk가 없어요');
  const desk = new DeskProcess(exe, 8000);
  t.after(() => desk.close());
  const locked = async () => ((await desk.call('idle')) as { locked?: boolean }).locked;

  let id = '';
  await until('탭 열기', async () => {
    const { targetInfos } = await wire.send<{ targetInfos: { targetId: string; url: string }[] }>(
      'Target.getTargets',
    );
    id = targetInfos.find((x) => x.url === url)?.targetId ?? '';
    return id !== '';
  });
  assert.equal(await locked(), false);
  lock();
  await until('잠긴 것 알기', async () => (await locked()) === true);

  const tab = await PageTab.open(wire, id);
  await tab.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  const js = async (expression: string) =>
    (
      await tab.send<{ result: { value: unknown } }>('Runtime.evaluate', {
        expression,
        returnByValue: true,
      })
    ).result.value;
  // 주소가 먼저 잡히고 글은 나중에 온다
  const shown = "document.readyState === 'complete' && !!document.getElementById('b')";
  await until('페이지 뜨기', async () => (await js(shown)) === true);
  const [x, y] = (await js(
    '(()=>{const q=b.getBoundingClientRect();return [q.x+20,q.y+20]})()',
  )) as [number, number];
  for (const type of ['mousePressed', 'mouseReleased'])
    await tab.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
  await js('t.focus()');
  await tab.send('Input.insertText', { text: '안녕' });
  assert.deepEqual(await js('[c, t.value]'), [1, '안녕']);
  await tab.close();
});
