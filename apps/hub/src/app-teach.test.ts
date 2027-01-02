import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { type Browser, chromium } from 'playwright-core';
import { AppBridge } from './app-bridge';
import type { AppCommands } from './app-commands';
import { AppPreview } from './app-preview';
import type { TaughtItem, TeachView } from './teach/teach-view';
import { teachLines } from './teach/teach-view';

// 한 번 보여 주면 배운다의 화면 (docs/허브.md 8r-2장): 앱의 자동화 화면과 따라다니는 O.D

const path = process.env.MOIDA_HUB_BROWSER ?? '/opt/pw-browsers/chromium';
const skip = !existsSync(path);
const OF = ['연차', '반차', '외근'];
const ITEM: TaughtItem = {
  ...{ id: 'aaaaaaaaaaaa', site: 'gw.example.com', name: '반차 임시 보관', ok: 0 },
  ...{ url: 'https://gw.example.com/leave', proof: '임시 보관했습니다' },
  lines: teachLines([
    { press: '부재' },
    { press: '반차', from: '구분', of: OF },
    { press: '오후', from: '시간' },
    { type: '날짜' },
    { type: '사유' },
    { press: '임시 보관' },
  ]),
  ...{ learned: null, fixes: [], eyed: [] },
};
const OLD: TaughtItem = { ...ITEM, id: 'bbbbbbbbbbbb', name: '주간 보고 올리기', ok: 4 };
const NONE: TeachView = {
  now: null,
  items: [],
  shown: null,
  error: null,
  after: { now: null, learned: null, note: null },
};
const WATCH: TeachView['now'] = {
  ...{ state: 'watch', name: '반차 임시 보관', site: 'gw.example.com', hint: '' },
  lines: ['부재 누르기', '구분에서 반차 고르기', '날짜 쓰기 (쓴 글은 저장 안 함)'],
};

async function opened(t: TestContext) {
  const browser: Browser = await chromium.launch({ executablePath: path });
  const sent: unknown[] = [];
  const bridge = new AppBridge({ web: (hub) => `https://moida.test/${hub}` });
  const known: Partial<AppCommands> = {
    teach: (p) => sent.push(p),
    job: (p) => p.do === 'send' && sent.push(p),
  };
  const commands = new Proxy({} as AppCommands, {
    get: (_, name) => known[name as keyof AppCommands] ?? (() => {}),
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
  const heard = async (press: object) => {
    const has = () => sent.some((s) => JSON.stringify(s) === JSON.stringify(press));
    for (let i = 0; i < 100 && !has(); i++) await page.waitForTimeout(20);
    assert.ok(has(), `${JSON.stringify(press)} ← ${JSON.stringify(sent)}`);
  };
  const save = async (name: string) => {
    if (process.env.OUT) await page.screenshot({ path: `${process.env.OUT}/${name}.png` });
  };
  bridge.login('done', 'https://moida.test');
  bridge.status({
    ...{ name: '노트북', connected: true, hubId: '0193e000-0000-7000-8000-000000000099' },
    ...{ paused: false, running: 0, refused: null, waits: [], shares: [], asks: [] },
    ...{ hands: ['desktop'], grants: [] },
  });
  bridge.tell('works', { items: [], loaded: true, error: null });
  bridge.tell('page', { on: true, state: 'on', address: null } as never);
  bridge.tell('teach', { ...NONE, items: [OLD] });
  await page.goto(url);
  await page.getByText('무엇을 할까요?').waitFor();
  await page
    .getByRole('navigation', { name: '메뉴' })
    .getByRole('button', { name: '자동화' })
    .click();
  /** 보여 준 마지막 화면 대신 쓸 사진 */
  const shot = async () => {
    const [w, h] = [960, 620];
    const other = await browser.newPage({ viewport: { width: w, height: h } });
    await other.setContent(
      `<body style="font:15px sans-serif;padding:32px"><h2>부재 신청</h2><p>구분 반차 · 시간 오후</p><button>임시 보관</button><p>임시 보관했습니다</p>`,
    );
    const jpeg = await other.screenshot({ type: 'jpeg', quality: 55 });
    await other.close();
    return `data:image/jpeg;base64,${jpeg.toString('base64')}`;
  };
  return { page, bridge, sent, heard, save, errors, shot };
}

test('이름을 적고 보여 주기를 누르면, 본 것이 한 줄씩 쌓이고, 끝나면 차례를 고친다', {
  skip,
}, async (t) => {
  const { page, bridge, heard, save, errors, shot } = await opened(t);
  await page.getByRole('button', { name: /한 번 보여 주기/ }).click();
  await page.getByText('보여 주는 동안 누른 저장과 제출은 실제로 돼요').waitFor();
  const name = page.getByRole('textbox', { name: '보여 줄 일의 이름' });
  await name.fill('반차 임시 보관');
  // 그사이 목록이 새로 와도 쓰던 글은 그대로다
  bridge.tell('teach', { ...NONE, items: [OLD] });
  await page.waitForTimeout(50);
  assert.equal(await name.inputValue(), '반차 임시 보관');
  await save('teach-start');
  await page.getByRole('button', { name: '보여 주기', exact: true }).click();
  await heard({ do: 'start', name: '반차 임시 보관' });

  const find = { ...WATCH, state: 'find', lines: [], site: '', hint: '시크릿 창은 보지 않아요' };
  bridge.tell('teach', { ...NONE, items: [OLD], now: find as TeachView['now'] });
  await page.getByText('시크릿 창은 보지 않아요').waitFor();
  assert.equal(await page.getByRole('button', { name: '다 했어요' }).count(), 0);
  bridge.tell('teach', { ...NONE, items: [OLD], now: WATCH });
  await page.getByText('구분에서 반차 고르기').waitFor();
  await save('teach-watch');
  await page.getByRole('button', { name: '다 했어요' }).click();
  await heard({ do: 'done' });

  const shown = { id: ITEM.id, photo: await shot(), ms: 48_000, notes: [], chatId: null };
  const done: TeachView = { ...NONE, items: [ITEM, OLD], shown };
  // 다른 화면을 보고 있어도 끝나면 이 화면으로 온다
  await page.keyboard.press('Escape');
  bridge.tell('teach', done);
  bridge.answerReady('teachReady');
  await page.getByText('보여 주기를 마쳤어요 · 48초 · 동작 6개').waitFor();
  await page.getByRole('img', { name: '보여 주신 화면' }).waitFor();
  await save('teach-done');
  await page.getByRole('button', { name: /^구분: 늘 같게/ }).click();
  await heard({ do: 'flip', id: ITEM.id, n: 2, to: 'each' });
  const say = page.getByRole('textbox', { name: '말로 고치기' });
  await say.fill('시간은 할 때마다 물어봐');
  await say.press('Enter');
  await page.waitForTimeout(100);
  assert.deepEqual(errors, []);
});

test('해 보기는 채울 것을 적어 주고, 버리기는 두 번 누른다. 말로 고치기는 그 일의 이름과 함께 간다', {
  skip,
}, async (t) => {
  const { page, bridge, sent, heard, errors } = await opened(t);
  bridge.tell('teach', { ...NONE, items: [ITEM, OLD] });
  const row = page.getByRole('button', { name: /^반차 임시 보관/ });
  await row.click();
  assert.equal(await page.getByRole('img', { name: '보여 주신 화면' }).count(), 0);
  await page.getByRole('button', { name: '버리기' }).click();
  assert.deepEqual(sent, []);
  await page.getByRole('button', { name: '정말 버리기' }).click();
  await heard({ do: 'drop', id: ITEM.id });

  await row.click();
  const say = page.getByRole('textbox', { name: '말로 고치기' });
  await say.fill('시간은 할 때마다 물어봐');
  await say.press('Enter');
  for (let i = 0; i < 100 && sent.length < 2; i++) await page.waitForTimeout(20);
  const job = sent[1] as unknown as { text: string };
  assert.equal(job.text, '보여 준 일 "반차 임시 보관" 고치기: 시간은 할 때마다 물어봐');

  await page
    .getByRole('navigation', { name: '메뉴' })
    .getByRole('button', { name: '자동화' })
    .click();
  await row.click();
  await page.getByRole('button', { name: '한번 해 보기' }).click();
  assert.equal(
    await page.getByLabel('Moda에게 할 말').inputValue(),
    '"반차 임시 보관" 해 줘 (gw.example.com).\n날짜: \n사유: ',
  );
  assert.deepEqual(errors, []);
});

test('O.D는 숨겨 두었어도 떠서 본 것을 적고, 거기서 끝낸다', { skip }, async (t) => {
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
  const hub = (m: object) => page.evaluate(`hub(${JSON.stringify(m)})`);
  const mood = {
    ...{ type: 'buddy', mood: 'work', title: '반차 임시 보관', thought: '', more: 0, moda: 0 },
    ...{ doing: '보고 있어요. 평소처럼 해 보세요', outside: true, chatId: null },
  };
  await hub(mood);
  await hub({ type: 'teach', ...NONE, now: { ...WATCH, lines: [] } });
  // 전체 화면 앱 옆에서 접히는 때에도 보고 있다는 것은 보인다
  await page.evaluate('setPose({ hover: false, left: true, up: true, fold: true })');
  assert.ok(await page.getByText('보고 있어요').isVisible());
  assert.equal(await page.getByRole('button', { name: '다 했어요' }).isVisible(), false);
  const long = [...WATCH.lines, '사유 쓰기', '첨부 누르기', '닫기 누르기', '임시 보관 누르기'];
  await hub({ type: 'teach', ...NONE, now: { ...WATCH, lines: long } });
  assert.equal(await page.locator('#seen li').count(), 6);
  assert.equal(await page.locator('#seen').getAttribute('start'), '2');
  if (process.env.OUT)
    await page.screenshot({
      path: `${process.env.OUT}/teach-od.png`,
      clip: { x: 60, y: 120, width: 420, height: 440 },
    });
  // 마우스를 올리면 둥실거리는 것을 멈춘다
  await page.evaluate('setPose({ hover: true })');
  await page.getByRole('button', { name: '다 했어요' }).click();
  await page.getByRole('button', { name: '그만두기' }).click();
  const told = (await page.evaluate('invoked')) as [string, { line?: string }][];
  const lines = told.flatMap(([, a]) => (a?.line ? [JSON.parse(a.line)] : []));
  const teach = lines.filter((m) => m.type === 'teach');
  assert.deepEqual(teach, [
    { type: 'teach', do: 'done' },
    { type: 'teach', do: 'quit' },
  ]);
  await hub({ type: 'teach', ...NONE });
  assert.equal(await page.locator('#learn').isVisible(), false);
  assert.deepEqual(errors, []);
});
