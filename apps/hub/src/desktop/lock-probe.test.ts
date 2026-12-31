// 한 번 재고 지운다: 화면이 잠겼을 때 Chrome 직접 연결과 데스크톱 손이 되는가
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

const WIN = process.platform === 'win32';
const MAC = process.platform === 'darwin';
const EXE = WIN
  ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
  : MAC
    ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
    : '/opt/pw-browsers/chromium';
const PAGE = `<!doctype html><meta charset="utf-8"><title>LOCK</title><style>button,input{font-size:30px;display:block}</style>
<button id="b">BTN</button><input id="t"><div id="f"></div><script>window.c=0;window.r=0;window.v=[];b.onclick=()=>c++;
const tick=()=>{r++;requestAnimationFrame(tick)};tick();document.onvisibilitychange=()=>v.push(document.visibilityState)</script>`;

type J = Record<string, unknown>;

test('probe', { timeout: 300_000 }, async () => {
  const site = createServer((_, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(PAGE);
  });
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(site.address() as AddressInfo).port}/`;
  const home = mkdtempSync(join(tmpdir(), 'lock-'));
  const flags = ['--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0'];
  if (WIN) flags.push('--do-not-de-elevate');
  if (!WIN && !MAC) flags.push('--headless=new', '--no-sandbox');
  const chrome = spawn(EXE, [...flags, `--user-data-dir=${home}`, url], { stdio: 'ignore' });
  const door = join(home, 'DevToolsActivePort');
  for (let i = 0; i < 300 && !existsSync(door); i++) await nap(100);
  await nap(1500);
  const [port, path] = readFileSync(door, 'utf8').split('\n');
  const wire = await PageWire.open(`ws://127.0.0.1:${port}${path}`, 5000, () => {});
  if (!wire) throw new Error('붙지 못함');
  const found = DeskProcess.find();
  const desk = found ? new DeskProcess(found, 8000) : null;
  const note = WIN ? 'notepad' : 'TextEdit';
  if (WIN) spawn('notepad.exe', { stdio: 'ignore', detached: true }).unref();
  if (MAC) execFileSync('/usr/bin/open', ['-a', 'TextEdit', '--new', '-e', '/etc/hosts']);
  await nap(3000);
  const say = async (round: string, name: string, run: () => Promise<unknown>) => {
    const from = Date.now();
    const out = await run().then(
      (v) => `ok ${JSON.stringify(v)?.slice(0, 260)}`,
      (e) => `FAIL ${String(e).slice(0, 200)}`,
    );
    console.log(`[${round}] ${name} ${Date.now() - from}ms ${out}`);
  };
  const locked = (): string => {
    try {
      if (WIN)
        return execFileSync('tasklist', ['/FI', 'IMAGENAME eq LogonUI.exe'])
          .toString()
          .includes('LogonUI')
          ? 'LogonUI 있음'
          : 'LogonUI 없음';
      if (MAC)
        return (
          /IOConsoleLocked" = (\w+)/.exec(
            execFileSync('/usr/sbin/ioreg', ['-n', 'Root', '-d1']).toString(),
          )?.[1] ?? '?'
        );
    } catch (e) {
      return String(e).slice(0, 100);
    }
    return '-';
  };
  const { targetInfos } = await wire.send<{ targetInfos: { targetId: string; url: string }[] }>(
    'Target.getTargets',
  );
  const id = targetInfos.find((t) => t.url === url)?.targetId ?? '';
  let refs: { win?: string; note?: string } = {};
  const round = async (name: string) => {
    console.log(`[${name}] 잠김: ${locked()}`);
    await say(name, 'PageTab.find', async () => {
      const tab = await PageTab.find(wire, url, 'LOCK');
      const got = tab !== null;
      await tab?.close();
      return got;
    });
    const tab = await PageTab.open(wire, id);
    const js = async (expression: string) =>
      (
        await tab.send<{ result: { value: unknown } }>('Runtime.evaluate', {
          expression,
          returnByValue: true,
        })
      ).result.value;
    await say(name, 'visibility', () =>
      js('[document.visibilityState,document.hasFocus(),v.join()]'),
    );
    await say(name, 'raf/초', async () => {
      const a = Number(await js('r'));
      await nap(1000);
      return Number(await js('r')) - a;
    });
    for (const emu of [false, true]) {
      await tab.send('Emulation.setFocusEmulationEnabled', { enabled: emu });
      const at = (await js(
        '(()=>{const q=b.getBoundingClientRect();return [q.x+20,q.y+20]})()',
      )) as number[];
      await say(name, `누르기 emu=${emu}`, async () => {
        const was = Number(await js('c'));
        for (const type of ['mousePressed', 'mouseReleased'])
          await tab.send('Input.dispatchMouseEvent', {
            type,
            x: at[0],
            y: at[1],
            button: 'left',
            clickCount: 1,
          });
        return Number(await js('c')) - was;
      });
      await say(name, `쓰기 emu=${emu}`, async () => {
        await js('t.value="",t.focus(),1');
        await tab.send('Input.insertText', { text: '안녕' });
        return js('t.value');
      });
      await say(
        name,
        `나무 emu=${emu}`,
        async () =>
          ((await tab.send<{ nodes: unknown[] }>('Accessibility.getFullAXTree')).nodes ?? [])
            .length,
      );
      await say(
        name,
        `사진 emu=${emu}`,
        async () =>
          (
            (await tab.send<{ data: string }>('Page.captureScreenshot', { format: 'jpeg' })).data ??
            ''
          ).length,
      );
      await say(name, `visibility emu=${emu}`, () => js('document.visibilityState'));
    }
    await tab.send('Emulation.setFocusEmulationEnabled', { enabled: false });
    await tab.close();
    if (!desk) return;
    await say(name, 'desk idle', () => desk.call('idle'));
    await say(name, 'desk front', () => desk.call('front'));
    await say(name, 'desk windows', async () => {
      const { windows } = (await desk.call('windows')) as { windows: J[] };
      refs = {
        win: (windows.find((w) => /chrome/i.test(String(w.app)))?.window as string) ?? refs.win,
        note:
          (windows.find((w) => String(w.app).toLowerCase() === note.toLowerCase())
            ?.window as string) ?? refs.note,
      };
      return windows.map((w) => [w.app, w.front]);
    });
    await say(name, 'desk url', () => desk.call('url', { window: refs.win }));
    let nodes: J[] = [];
    await say(name, 'desk tree(글)', async () => {
      nodes = ((await desk.call('tree', { window: refs.note, max: 300 })) as { nodes: J[] }).nodes;
      return nodes.length;
    });
    const box = nodes.find((n) => /edit|document|text|field/i.test(String(n.role)));
    await say(name, 'desk set(글)', async () => [
      box?.role,
      await desk.call('act', { ref: box?.ref, do: 'set', value: `글 ${name}` }),
    ]);
    await say(
      name,
      'desk shot(글)',
      async () => JSON.stringify(await desk.call('shot', { window: refs.note })).length,
    );
    await say(
      name,
      'desk shot(chrome)',
      async () => JSON.stringify(await desk.call('shot', { window: refs.win })).length,
    );
    await say(
      name,
      'desk screen',
      async () =>
        JSON.stringify(
          await desk.call('screen', { monitor: 1, max: 240_000, area: 1_150_000, hide: [] }),
        ).length,
    );
    await say(name, 'desk focus', () => desk.call('focus', { window: refs.note }));
  };
  await round('열림');
  try {
    if (WIN) execFileSync('rundll32.exe', ['user32.dll,LockWorkStation']);
    if (MAC)
      execFileSync('/usr/bin/python3', [
        '-c',
        "import ctypes;ctypes.CDLL('/System/Library/PrivateFrameworks/login.framework/Versions/Current/login').SACLockScreenImmediate()",
      ]);
  } catch (e) {
    console.log('잠그기 실패', String(e).slice(0, 300));
  }
  await nap(8000);
  await round('잠김');
  await nap(25_000);
  await round('잠김 30초 뒤');
  desk?.close();
  chrome.kill('SIGKILL');
  site.closeAllConnections();
  site.close();
  setTimeout(() => process.exit(0), 500);
});
