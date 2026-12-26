import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { type DeskClient, DeskProcess } from '../desktop/desk-client';
import { ChromeDoor } from './chrome-door';
import { DeskChromeHelp } from './chrome-help';
import { ChromeLink, type LinkState } from './chrome-link';

// 실제 Chrome에서 스위치 하나로 붙는다 (docs/허브.md 8n장): 설정을 켜고, 묻는 창에서 허용을 누르고, 끄면 설정도 끈다.
// 화면이 있는 컴퓨터에서만 돈다: MOIDA_DESK_SMOKE=1 일 때만 (CI의 Windows · macOS 칸). 새 사용자 폴더의 Chrome을 쓰고 끝나면 끈다

const ON = process.env.MOIDA_DESK_SMOKE === '1';
const EXE =
  process.platform === 'win32'
    ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
    : '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const APP = process.platform === 'win32' ? 'chrome' : 'google chrome';

const front = async (desk: DeskClient) =>
  ((await desk.call('front')) as { window?: string } | null)?.window;

/** 누른 뒤 상자가 어떻게 보이는지와 Chrome이 실제로 문을 열었는지 */
const after = async (desk: DeskClient, window: string, home: string) => {
  await sleep(300);
  const { nodes = [] } = (await desk.call('tree', { window, max: 600 }).catch(() => ({}))) as {
    nodes?: { role: string; name: string }[];
  };
  const seen = nodes.filter((n) => n.role === 'checkbox' || /running|starting|127\.0/.test(n.name));
  const door = existsSync(join(home, 'DevToolsActivePort'));
  console.log('did look', door, JSON.stringify(seen).slice(0, 900));
};

/** 무엇을 했고 무엇이 실패했는지 기록에 남긴다 (읽기는 실패한 것만) */
const told = (desk: DeskClient, home: string): DeskClient => ({
  close: () => desk.close(),
  call: async (op, args) => {
    const quiet = ['tree', 'windows', 'front', 'url', 'tabs'].includes(op);
    try {
      const out = await desk.call(op, args);
      if (!quiet) console.log('did', op, JSON.stringify(args), JSON.stringify(out).slice(0, 200));
      if (op === 'act') await after(desk, String((await front(desk)) ?? ''), home);
      return out;
    } catch (e) {
      console.log('fail', op, JSON.stringify(args), String(e));
      throw e;
    }
  },
});

for (const lang of ['en-US', 'ko'])
  test(`실제 Chrome(${lang}): 스위치 하나로 붙고, 끄면 되돌린다`, {
    skip: !ON,
    timeout: 150_000,
  }, async (t) => {
    const path = DeskProcess.find();
    assert.ok(path, '손가락 실행 파일이 없어요 (MOIDA_HUB_DESK)');
    if (!existsSync(EXE)) return t.skip('Chrome이 없는 컴퓨터예요');
    const desk = new DeskProcess(path);
    const home = mkdtempSync(join(tmpdir(), 'moida-allow-'));
    const flags = ['--no-first-run', '--no-default-browser-check', '--do-not-de-elevate'];
    const mac = process.platform === 'darwin' ? ['-AppleLanguages', `(${lang})`] : [];
    const chrome = spawn(
      EXE,
      [...flags, `--lang=${lang}`, `--user-data-dir=${home}`, ...mac, 'https://example.com/'],
      { stdio: 'ignore' },
    );
    const states: LinkState[] = [];
    const link = new ChromeLink(
      join(home, 'hub-page.json'),
      new ChromeDoor(home),
      (v) => {
        states.push(v.state);
        console.log('state', v.state);
      },
      undefined,
      new DeskChromeHelp(told(desk, home), new ChromeDoor(home)),
    );
    /** 안 됐을 때 까닭을 보게 창들의 나무를 적는다 */
    const show = async () => {
      const { windows } = (await desk.call('windows', { app: APP })) as {
        windows: { window: string }[];
      };
      console.log('windows', JSON.stringify(windows));
      for (const { window } of windows)
        console.log(
          JSON.stringify(await desk.call('tree', { window, max: 150 }).catch(String)).slice(
            0,
            9000,
          ),
        );
    };
    t.after(() => {
      link.close();
      desk.close();
      chrome.kill();
    });
    const perm = (await desk.call('perm')) as { accessibility?: boolean };
    if (process.platform === 'darwin' && perm.accessibility !== true)
      return t.skip('손쉬운 사용 권한이 없는 컴퓨터예요');
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      await sleep(1000);
      const now = (await desk.call('windows', { app: APP })) as { windows: unknown[] };
      up = now.windows.length > 0;
    }
    await sleep(4000);

    await link.set(true);
    const from = Date.now();
    const wire = await link.connect(45_000, true);
    console.log('took(ms)', Date.now() - from, states.join(' '));
    if (!wire) await show();
    assert.ok(wire, '붙지 못했어요');
    const version = await wire.send<{ product: string }>('Browser.getVersion');
    console.log(version.product);
    assert.ok(!states.includes('asking'), '사람이 눌러야 했어요');
    await link.set(false);
    if (link.view().left) await show();
    assert.deepEqual(link.view(), { on: false, state: 'off' });
    assert.equal(await new ChromeDoor(home).address(), null, 'Chrome 설정이 켜져 있어요');
  });
