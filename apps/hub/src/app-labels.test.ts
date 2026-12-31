import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { chromium, type Page } from 'playwright-core';
import { AppBridge } from './app-bridge';
import type { AppCommands } from './app-commands';
import { AppPreview } from './app-preview';
import type { TalkLine } from './ask/hub-talk';

// 알려 준 아이콘 이름의 카드와 목록 (docs/허브.md 8n-2장)

const path = process.env.MOIDA_HUB_BROWSER ?? '/opt/pw-browsers/chromium';
const CHAT = '0193e000-0000-7000-8000-0000000000e2';
const time = (minutes: number) => new Date(Date.UTC(2026, 11, 31, 3, minutes)).toISOString();
const line = (kind: TalkLine['kind'], text: string, minutes: number): TalkLine => ({
  ...{ kind, text, at: time(minutes) },
});
const scale = process.env.OUT ? 2 : 1;
const shoot = async (page: Page, name: string) => {
  if (process.env.OUT) await page.screenshot({ path: `${process.env.OUT}/${name}.png` });
};

test('알려 준 이름은 그 답 아래에 카드로, 권한 탭에 목록으로 보이고 지울 수 있다', {
  skip: !existsSync(path),
}, async (t) => {
  const offs: string[] = [];
  const bridge = new AppBridge({ web: (hub) => `https://moida.test/${hub}` });
  const known: Partial<AppCommands> = { labelOff: (id) => offs.push(id) };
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
    ...{ viewport: { width: 1200, height: 760 }, deviceScaleFactor: scale },
  });
  page.setDefaultTimeout(5000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // 메신저 아이콘을 찍은 사진
  await page.setContent(
    '<body style="margin:0;background:#2f5fd0"><svg width="96" height="96" viewBox="-4 -4 32 32" fill="none" stroke="#fff" stroke-width="2"><path d="M4 5h16v11H9l-5 4z"/></svg>',
  );
  const clip = { x: 0, y: 0, width: 96, height: 96 };
  const photo = (await page.screenshot({ type: 'jpeg', clip })).toString('base64');
  bridge.login('done', 'https://moida.test');
  bridge.status({
    ...{ name: '노트북', connected: true, hubId: CHAT, paused: false, running: 0 },
    ...{ refused: null, waits: [], shares: [], asks: [], hands: ['desktop'], grants: [] },
  });
  const item = { chatId: CHAT, title: '메신저 아이콘', from: 'app', state: 'done', ask: null };
  const more = { doing: '', kind: 'desktop', queued: false, rivals: false, progress: null };
  bridge.tell('works', {
    ...{
      items: [{ ...item, ...more, place: null, at: time(9) } as never],
      loaded: true,
      error: null,
    },
  });
  const label = { site: 'erp.example', photo };
  bridge.tell('labels', {
    items: [
      { ...label, id: 'aa', name: '메신저', at: time(2), chatId: CHAT, found: false },
      { ...label, id: 'bb', name: '게시판', at: time(2), chatId: null, found: true },
    ],
  });
  await page.goto(url);
  await page
    .getByRole('button', { name: /^메신저 아이콘/ })
    .first()
    .click();
  bridge.tell('job', {
    ...{ chatId: CHAT, state: 'done', error: null, message: null, live: null, spent: null },
    lines: [
      line('me', '위쪽 줄의 이 말풍선 모양이 메신저 아이콘이야. 기억해 줘', 1),
      line('final', '메신저로 기억했어요. 다음부터는 묻지 않고 이 아이콘으로 열게요.', 3),
      line('me', '고마워', 4),
      line('final', '필요하면 다른 아이콘도 알려 주세요.', 5),
    ],
  });
  const card = page.locator('.log .labcards');
  await card.getByText('erp.example · 직접 알려 준 이름').waitFor();
  assert.equal(await card.count(), 1);
  assert.match(await card.innerText(), /메신저/);
  const order = await page.locator('.log').evaluate((log) =>
    Array.from(log.children)
      .map((e) => e.className)
      .join(' | '),
  );
  assert.match(order, /^me \| a final \| card grants labcards \| me \| a final/, order);
  await shoot(page, 'teach-card');
  await card.getByRole('button', { name: 'erp.example 메신저 이름 지우기' }).click();
  await page.getByRole('button', { name: '설정', exact: true }).click();
  await page.getByText('아이콘 이름', { exact: true }).waitFor();
  await page.getByText('erp.example · Moda가 알아낸 이름').waitFor();
  await page.getByRole('button', { name: 'erp.example 게시판 이름 지우기' }).click();
  await shoot(page, 'teach-list');
  assert.deepEqual(offs, ['aa', 'bb']);
  bridge.tell('labels', { items: [] });
  await page.getByText('아이콘 이름', { exact: true }).waitFor({ state: 'detached' });

  // 알아낸 이름이 맞는지 묻는 창: 그 아이콘의 사진과 아니요 · 맞아요
  const what = '"메신저" 아이콘 누르기';
  const detail = {
    ...{ title: '"메신저" 아이콘이 맞나요?', icon: photo },
    fields: [],
  };
  const answer = bridge.ask({
    ...{ hand: 'desktop', verb: 'do', what, detail, target: null, goal: '메신저 열기' },
  });
  await page.getByText('"메신저" 아이콘이 맞나요?').waitFor();
  assert.equal(await page.getByRole('alertdialog').locator('.labpic img').count(), 1);
  await page.getByRole('button', { name: '아니요', exact: true }).waitFor();
  await shoot(page, 'icon-ask');
  await page.getByRole('button', { name: '맞아요', exact: true }).click();
  assert.equal(await answer, true);
  assert.deepEqual(errors, []);
});
