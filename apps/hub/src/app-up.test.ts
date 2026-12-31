import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { AppBridge } from './app-bridge';
import type { AppCommands } from './app-commands';
import { AppPreview } from './app-preview';

// 앱 껍데기에서 화면이 core보다 먼저 뜨거나, core만 다시 뜰 때 (docs/허브.md 8d장)

const path = process.env.MOIDA_HUB_BROWSER ?? '/opt/pw-browsers/chromium';
const CHAT = '0193e000-0000-7000-8000-0000000000e2';

interface Shell {
  up: boolean;
  got: { type: string; open?: boolean; do?: string; chatId?: string }[];
  say: (msg: object) => void;
}

test('core가 늦게 떠도, 다시 떠도 작업 목록과 보던 작업을 다시 청한다', {
  skip: !existsSync(path),
}, async (t) => {
  const app = new AppPreview(
    new AppBridge(),
    new Proxy({} as AppCommands, { get: () => () => {} }),
  );
  const url = await app.listen();
  const browser = await chromium.launch({ executablePath: path });
  t.after(async () => {
    await browser.close();
    app.close();
  });
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // Tauri 껍데기 흉내: core가 뜨기 전에 보낸 줄은 거절하고 버린다
  await page.addInitScript(() => {
    const heard: ((e: { payload: string }) => void)[] = [];
    const shell: Shell = {
      up: false,
      got: [],
      say: (msg) => {
        for (const fn of heard) fn({ payload: JSON.stringify(msg) });
      },
    };
    Object.assign(window, {
      shell,
      __TAURI__: {
        event: {
          listen: async (_: string, fn: (e: { payload: string }) => void) => heard.push(fn),
        },
        core: {
          invoke: async (name: string, args?: { line?: string }) => {
            if (name !== 'hub_send') return;
            if (!shell.up) throw new Error('core가 아직 안 떴어요');
            shell.got.push(JSON.parse(args?.line ?? '{}'));
          },
        },
      },
    });
  });
  await page.goto(url);
  /** core가 떴다: 로그인까지 알리고, 그 뒤 화면이 청한 것 */
  const start = (more: object[] = []) =>
    page.evaluate(
      ([lines]) => {
        const { shell } = window as unknown as { shell: Shell };
        Object.assign(shell, { up: true, got: [] });
        for (const msg of lines as object[]) shell.say(msg);
        return shell.got;
      },
      [[{ type: 'up' }, { type: 'login', state: 'done', site: 'https://moida.test' }, ...more]],
    );
  const asked = (await start()).filter((m) => m.type === 'works' || m.type === 'watch');
  assert.deepEqual(asked.at(-1), { type: 'works', open: true });
  assert.ok(asked.some((m) => m.type === 'watch' && m.open === true));

  await page.evaluate((chatId) => {
    const { shell } = window as unknown as { shell: Shell };
    const at = new Date().toISOString();
    shell.say({
      type: 'works',
      loaded: true,
      error: null,
      items: [
        {
          ...{ chatId, title: '안녕 보내기', from: 'app', state: 'working', ask: null, at },
          ...{ progress: null, doing: '', queued: false, kind: 'desktop', place: null },
        },
      ],
    });
  }, CHAT);
  await page.getByText('안녕 보내기').first().click();
  const again = await start();
  assert.ok(again.some((m) => m.type === 'job' && m.do === 'open' && m.chatId === CHAT));
  assert.ok(again.some((m) => m.type === 'works' && m.open === true));
  assert.deepEqual(errors, []);
});
