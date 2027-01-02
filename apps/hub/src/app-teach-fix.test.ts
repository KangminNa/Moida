import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { chromium, type Page } from 'playwright-core';
import { AppBridge } from './app-bridge';
import type { AppCommands } from './app-commands';
import { AppPreview } from './app-preview';
import type { AfterView } from './teach/teach-after';
import { type TaughtItem, type TeachView, teachLines } from './teach/teach-view';

// 이어서 해 주신 것을 배우는 화면 (docs/허브.md 8r-3장): 자동화의 그 일 페이지와 따라다니는 O.D

const path = process.env.MOIDA_HUB_BROWSER ?? '/opt/pw-browsers/chromium';
const skip = !existsSync(path);
const LINES = teachLines([
  ...[{ press: '부재' }, { press: '연차', from: '구분' }, { press: '오후', from: '시간' }],
  ...[{ type: '날짜' }, { press: '본사', from: '근무지' }, { press: '임시 보관' }],
]);
const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
const SAY = '근무지 칸이 새로 생겨서 본사 고르기를 더했어요';
const ITEM: TaughtItem = {
  ...{ id: 'aaaaaaaaaaaa', site: 'gw.example.com', name: '반차 임시 보관', ok: 3 },
  ...{ url: 'https://gw.example.com/leave', proof: '임시 보관했습니다' },
  lines: LINES.map((l, i) => (i === 4 ? { ...l, fresh: true as const } : l)),
  learned: { at: day(1), how: 'continued', what: SAY },
  fixes: [
    { at: day(1), how: 'continued', what: '근무지에서 본사 고르기를 더함' },
    { at: day(4), how: 'said', what: '구분을 늘 연차로 바꿈' },
    { at: day(9), how: 'shown', what: '직접 보여 주셨어요' },
  ],
  eyed: [
    {
      say: '시간을 오후에서 오전으로 한 번 고치셨어요',
      next: '한 번 더 고치시면 할 때마다 정함으로 바꿀게요',
    },
  ],
};
const OFF: AfterView = { now: null, learned: null, note: null };
const view = (items: readonly TaughtItem[], after = OFF): TeachView => ({
  ...{ now: null, items, shown: null, error: null, after },
});
const shoot = async (page: Page, name: string, clip?: object) => {
  if (process.env.OUT)
    await page.screenshot({
      path: `${process.env.OUT}/${name}.png`,
      ...(clip && { clip }),
    } as never);
};

test('그 일 페이지: 배운 것과 되돌리기, 새 줄, 지켜보는 것, 고친 기록', { skip }, async (t) => {
  const browser = await chromium.launch({ executablePath: path });
  const sent: unknown[] = [];
  const bridge = new AppBridge({ web: (hub) => `https://moida.test/${hub}` });
  const commands = new Proxy({} as AppCommands, {
    get: (_, name) => (name === 'teach' ? (p: unknown) => sent.push(p) : () => {}),
  });
  const app = new AppPreview(bridge, commands);
  const url = await app.listen();
  t.after(async () => {
    await browser.close();
    app.close();
  });
  const page = await browser.newPage({
    ...{ viewport: { width: 1440, height: 900 }, deviceScaleFactor: process.env.OUT ? 2 : 1 },
  });
  page.setDefaultTimeout(5000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  bridge.login('done', 'https://moida.test');
  bridge.status({
    ...{ name: '노트북', connected: true, hubId: '0193e000-0000-7000-8000-000000000099' },
    ...{ paused: false, running: 0, refused: null, waits: [], shares: [], asks: [] },
    ...{ hands: ['desktop'], grants: [] },
  });
  bridge.tell('works', { items: [], loaded: true, error: null });
  bridge.tell('page', { on: true, state: 'on', address: null } as never);
  bridge.tell('teach', view([ITEM]));
  await page.goto(url);
  const menu = page.getByRole('navigation', { name: '메뉴' });
  await menu.getByRole('button', { name: '자동화' }).click();
  await page.getByRole('button', { name: /^반차 임시 보관/ }).click();
  const top = page.locator('.te-top');
  await top.getByText('이어서 해 주신 것을 배웠어요').waitFor();
  assert.match(await top.innerText(), /근무지 칸이 새로 생겨서 본사 고르기를 더했어요 · 어제/);
  const fresh = page.locator('.te-l li.fresh');
  assert.equal(await fresh.count(), 1);
  assert.match(await fresh.innerText(), /근무지[\s\S]*새로 배움/);
  await page.getByText('한 번 더 고치시면 할 때마다 정함으로 바꿀게요').waitFor();
  const log = (await page.locator('.te-log li').allInnerTexts()).map((l) => l.replace(/\s+/g, ' '));
  assert.match(log[0] ?? '', /^어제 근무지에서 본사 고르기를 더함 이어서 해 주심$/);
  assert.match(log[1] ?? '', /말씀해 주심$/);
  assert.match(log[2] ?? '', /보여 주심$/);
  await shoot(page, 'fix-page');
  await top.getByRole('button', { name: '되돌리기' }).click();
  for (let i = 0; i < 100 && sent.length === 0; i++) await page.waitForTimeout(20);
  assert.deepEqual(sent, [{ do: 'undo', id: ITEM.id }]);

  const undone = { at: day(0), how: 'undone', what: `되돌렸어요: ${SAY}` } as const;
  const back: TaughtItem = { ...ITEM, learned: null, fixes: [undone, ...ITEM.fixes], eyed: [] };
  bridge.tell('teach', view([{ ...back, lines: LINES.filter((_, i) => i !== 4) }]));
  await page.locator('.te-log em').getByText('되돌리심').waitFor();
  assert.equal(await page.locator('.te-top, .te-f, .te-eye').count(), 0);
  // 좁은 창에서도 옆으로 넘치지 않는다
  bridge.tell('teach', view([ITEM]));
  await page.setViewportSize({ width: 760, height: 900 });
  await top.waitFor();
  const wide = await page
    .locator('.te-top, .te-log, .te-l')
    .evaluateAll((all) =>
      all.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.className),
    );
  assert.deepEqual(wide, []);
  assert.deepEqual(errors, []);
});

test('O.D: 막히면 이어서 해 달라고 하고, 배운 것을 말하고, 되돌린다', { skip }, async (t) => {
  const browser = await chromium.launch({ executablePath: path });
  t.after(() => browser.close());
  const page = await browser.newPage({
    ...{ viewport: { width: 680, height: 980 }, deviceScaleFactor: process.env.OUT ? 2 : 1 },
  });
  page.setDefaultTimeout(5000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(`
    const heard = {};
    window.invoked = [];
    window.__TAURI__ = {
      core: { invoke: async (name, args) => { invoked.push([name, args]); } },
      event: { listen: (name, f) => { heard[name] = f; } },
    };
    window.hub = (m) => heard.hub({ payload: JSON.stringify(m) });
    window.setPose = (p) => heard['buddy-pose']({ payload: p });
  `);
  await page.goto(pathToFileURL(join(__dirname, '../app/buddy.html')).href);
  const say = async (after: AfterView, mood: object) => {
    const rest = { type: 'buddy', thought: '', more: 0, moda: 0, outside: true, chatId: null };
    await page.evaluate(`hub(${JSON.stringify({ type: 'teach', ...view([], after) })})`);
    await page.evaluate(`hub(${JSON.stringify({ ...rest, title: '반차 임시 보관', ...mood })})`);
  };
  const shown = async () => {
    const all = await page.locator('#learn button').all();
    const out: string[] = [];
    for (const b of all) if (await b.isVisible()) out.push(await b.innerText());
    return out;
  };
  const clip = { x: 60, y: 120, width: 420, height: 440 };
  const now = { name: '반차 임시 보관', stuck: '근무지를 무엇으로 할지 몰라요' };
  const stuck = { mood: 'wait', doing: '막혔어요. 이어서 해 주시면 배울게요', after: 'stuck' };
  await page.evaluate('setPose({ hover: true })');
  await say({ ...OFF, now: { ...now, lines: [] } }, { ...stuck, thought: now.stuck });
  assert.deepEqual(await shown(), ['그만두기']);
  const lines = ['근무지에서 본사 고르기'];
  await say({ ...OFF, now: { ...now, lines } }, { ...stuck, thought: now.stuck });
  assert.deepEqual(await shown(), ['다 했어요', '그만두기']);
  assert.ok(await page.getByText('근무지에서 본사 고르기').isVisible());
  await shoot(page, 'fix-od-stuck', clip);
  await page.getByRole('button', { name: '다 했어요' }).click();

  const learned = { id: ITEM.id, say: '다음부터 근무지는 본사로 고를게요' };
  await say(
    { ...OFF, learned },
    {
      ...{ mood: 'done', title: '배웠어요', doing: learned.say, after: 'learned' },
    },
  );
  assert.deepEqual(await shown(), ['알겠어요', '되돌리기']);
  assert.equal(await page.locator('#seen').isVisible(), false);
  await shoot(page, 'fix-od-learned', clip);
  await page.getByRole('button', { name: '되돌리기' }).click();
  await page.getByRole('button', { name: '알겠어요' }).click();

  // 끝낸 뒤에 보는 동안은 재촉하지 않는다
  await say(
    { ...OFF, now: { ...now, stuck: null, lines } },
    {
      ...{ mood: 'idle', doing: '고치실 것이 있으면 보고 배울게요', after: 'look' },
    },
  );
  assert.deepEqual(await shown(), ['그만두기']);
  assert.ok(await page.getByText('고치실 것이 있으면').isVisible());
  await shoot(page, 'fix-od-look', clip);
  await say(
    { ...OFF, note: '끝난 것을 확인하지 못했어요' },
    {
      ...{ mood: 'done', title: '', doing: '끝난 것을 확인하지 못했어요', after: 'note' },
    },
  );
  assert.deepEqual(await shown(), ['알겠어요']);
  await say(OFF, { mood: 'idle', title: '', doing: '' });
  assert.deepEqual(await shown(), []);
  const told = (await page.evaluate('invoked')) as [string, { line?: string }][];
  const teach = told.flatMap(([, a]) => (a?.line ? [JSON.parse(a.line)] : []));
  assert.deepEqual(
    teach.filter((m) => m.type === 'teach'),
    [
      { type: 'teach', do: 'done' },
      { type: 'teach', do: 'undo', id: ITEM.id },
      { type: 'teach', do: 'ok' },
    ],
  );
  assert.deepEqual(errors, []);
});
