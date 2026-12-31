import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { AppBridge } from './app-bridge';
import type { AppCommands } from './app-commands';
import { AppPreview } from './app-preview';

// 권한 탭의 사이트 지도 목록 (docs/허브.md 8n-6장)

const path = process.env.MOIDA_HUB_BROWSER ?? '/opt/pw-browsers/chromium';
const HUB = '0193e000-0000-7000-8000-0000000000e2';

test('기억한 사이트가 권한 탭에 보이고 지울 수 있다. 없으면 보이지 않는다', {
  skip: !existsSync(path),
}, async (t) => {
  const offs: string[] = [];
  const bridge = new AppBridge({ web: (hub) => `https://moida.test/${hub}` });
  const known: Partial<AppCommands> = { mapOff: (site) => offs.push(site) };
  const commands = new Proxy({} as AppCommands, {
    get: (_, name) => known[name as keyof AppCommands] ?? (() => {}),
  });
  const app = new AppPreview(bridge, commands);
  const url = await app.listen();
  const browser = await chromium.launch({ executablePath: path });
  t.after(async () => {
    await browser.close();
    app.close();
  });
  const page = await browser.newPage({
    ...{ viewport: { width: 1200, height: 760 }, deviceScaleFactor: process.env.OUT ? 2 : 1 },
  });
  page.setDefaultTimeout(5000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  bridge.login('done', 'https://moida.test');
  bridge.status({
    ...{ name: '노트북', connected: true, hubId: HUB, paused: false, running: 0 },
    ...{ refused: null, waits: [], shares: [], asks: [], hands: ['desktop'], grants: [] },
  });
  bridge.tell('maps', {
    items: [
      { site: 'erp.example', count: 14 },
      { site: 'mail.example', count: 3 },
    ],
  });
  await page.goto(url);
  await page.getByRole('button', { name: '설정', exact: true }).click();
  const title = page.getByText('사이트 지도', { exact: true });
  await title.waitFor();
  await page.getByText('화면 14개를 기억해요').waitFor();
  await title.scrollIntoViewIfNeeded();
  if (process.env.OUT) await page.screenshot({ path: `${process.env.OUT}/maps.png` });
  await page.getByRole('button', { name: 'erp.example 지도 지우기' }).click();
  await assert.doesNotReject(async () => {
    for (let i = 0; i < 50 && offs.length === 0; i++) await page.waitForTimeout(20);
  });
  assert.deepEqual(offs, ['erp.example']);
  bridge.tell('maps', { items: [] });
  await title.waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
});
