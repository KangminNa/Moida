import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { chromium, type Page } from 'playwright-core';
import { AppBridge } from './app-bridge';
import type { AppCommands } from './app-commands';
import { AppPreview } from './app-preview';

// Chrome 직접 연결이 꺼진 채 일한 대화의 켜기 카드 (docs/허브.md 8n-4장)

const path = process.env.MOIDA_HUB_BROWSER ?? '/opt/pw-browsers/chromium';
const CHAT = '0193e000-0000-7000-8000-0000000000e4';
const shoot = async (page: Page, name: string) => {
  if (process.env.OUT) await page.screenshot({ path: `${process.env.OUT}/${name}.png` });
};

test('꺼진 채 Chrome 일을 한 대화에만 켜기 카드를 보이고, 켜면 지금 상태를 알린다', {
  skip: !existsSync(path),
}, async (t) => {
  const turns: (boolean | null)[] = [];
  const bridge = new AppBridge({ web: (hub) => `https://moida.test/${hub}` });
  const known: Partial<AppCommands> = { page: (on) => turns.push(on) };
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
    ...{ name: '노트북', connected: true, hubId: CHAT, paused: false, running: 0 },
    ...{ refused: null, waits: [], shares: [], asks: [], hands: ['desktop'], grants: [] },
  });
  const at = new Date(Date.UTC(2026, 11, 31, 3, 9)).toISOString();
  const item = { chatId: CHAT, title: '영수증 올리기', from: 'app', state: 'done', ask: null };
  const more = { doing: '', kind: 'desktop', queued: false, rivals: false, progress: null };
  bridge.tell('works', {
    ...{ items: [{ ...item, ...more, place: null, at } as never], loaded: true, error: null },
  });
  const off = { on: false, state: 'off', apis: [], flows: [] } as const;
  bridge.tell('page', { ...off, offer: 'other-chat' });
  await page.goto(url);
  await page
    .getByRole('button', { name: /^영수증 올리기/ })
    .first()
    .click();
  bridge.tell('job', {
    ...{ chatId: CHAT, state: 'done', error: null, message: null, live: null, spent: null },
    lines: [
      { kind: 'me', text: '경비 사이트에 어제 영수증을 올려 줘', at },
      { kind: 'final', text: '영수증 1건을 올리고 저장된 것을 확인했어요.', at },
    ],
  });
  await page.getByText('영수증 1건을 올리고').waitFor();
  const card = page.locator('.log .labcards');
  assert.equal(await card.count(), 0, '다른 대화에서 권한 것은 보이지 않는다');
  bridge.tell('page', { ...off, offer: CHAT });
  await card.getByText('Chrome 일을 화면 사진으로 했어요').waitFor();
  assert.match(await card.innerText(), /로그인된 탭을 모두 볼 수 있어요/);
  await shoot(page, 'offer-off');
  await card.getByRole('button', { name: 'Chrome 직접 연결 켜기' }).click();
  bridge.tell('page', { ...off, on: true, state: 'on', offer: CHAT });
  await card.getByText('Chrome 직접 연결을 켰어요').waitFor();
  assert.equal(await card.getByRole('button').count(), 0);
  await shoot(page, 'offer-on');
  assert.deepEqual(turns, [true]);
  assert.deepEqual(errors, []);
});
