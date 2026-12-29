import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { AppBridge } from './app-bridge';
import type { AppCommands } from './app-commands';
import { AppPreview } from './app-preview';
import type { TalkLine, TalkState } from './ask/hub-talk';
import type { JobPress } from './ask/job-press';

// 일하는 중에 보낸 말: 앱 화면과 O.D 대화창에서 보내고 읽었는지 보기 (docs/허브.md 5g-2장)

const path = process.env.MOIDA_HUB_BROWSER ?? '/opt/pw-browsers/chromium';
const CHAT = '0193e000-0000-7000-8000-0000000000e2';
const at = new Date().toISOString();
const line = (kind: TalkLine['kind'], text: string, say?: TalkLine['say']): TalkLine => ({
  ...{ kind, text, at },
  ...(say ? { say } : {}),
});
const ASKED = line('me', '환불 금액이 0원이면 결제 API를 부르지 않게 해줘');
const DOING = line('progress', 'refund.ts를 고치고 테스트를 돌리는 중');
const MORE = '기록에 이유도 같이 남겨줘';
const DONE = line(
  'final',
  '0원이면 결제 API를 부르지 않고, 환불 기록에 이유를 함께 남기게 했어요.',
);
const STEPS: readonly { name: string; state: TalkState; lines: TalkLine[]; says: string[] }[] = [
  {
    ...{ name: 'now', state: 'working', says: ['지금 단계가 끝나면 읽어요'] },
    lines: [ASKED, DOING, line('me', MORE, 'now')],
  },
  {
    ...{ name: 'read', state: 'done', says: ['읽었어요'] },
    lines: [ASKED, DOING, line('me', MORE, 'read'), DONE],
  },
  {
    ...{ name: 'swap', state: 'working', says: ['하던 데서 이어서 바꿔요'] },
    lines: [ASKED, DOING, line('me', '0원 말고 100원 미만으로 해줘', 'swap')],
  },
];
const scale = process.env.OUT ? 2 : 1;

test('앱 화면: Enter는 이어서 말하기, Alt Enter는 멈추고 바꾸기. 말 아래에 상태', {
  skip: !existsSync(path),
}, async (t) => {
  const sends: Extract<JobPress, { do: 'send' }>[] = [];
  const bridge = new AppBridge({ web: (hub) => `https://moida.test/${hub}` });
  const job = (p: JobPress) => p.do === 'send' && sends.push(p);
  const commands = new Proxy({} as AppCommands, {
    get: (_, name) => (name === 'job' ? job : () => {}),
  });
  const app = new AppPreview(bridge, commands);
  const url = await app.listen();
  const browser = await chromium.launch({ executablePath: path });
  t.after(async () => {
    await browser.close();
    app.close();
  });
  bridge.status({
    ...{ name: '노트북', connected: true, hubId: CHAT, paused: false, running: 0 },
    ...{ refused: null, waits: [], shares: [], asks: [], hands: ['files', 'shell'], grants: [] },
  });
  const works = (state: 'working' | 'done') =>
    bridge.tell('works', {
      items: [
        {
          ...{ chatId: CHAT, title: '환불 고치기', from: 'app', state, ask: null, progress: null },
          ...{ doing: '', kind: 'code', queued: false, rivals: false, at },
          place: { dir: '/src/app', copy: null, branch: null },
        } as never,
      ],
      loaded: true,
      error: null,
    });
  const talk = (state: TalkState, lines: readonly TalkLine[]) =>
    bridge.tell('job', {
      ...{ chatId: CHAT, state, error: null, message: null, live: null, spent: null, lines },
    });
  works('working');
  const page = await browser.newPage({
    viewport: { width: 1200, height: 760 },
    deviceScaleFactor: scale,
  });
  page.setDefaultTimeout(5000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(url);
  await page
    .getByRole('button', { name: /^환불 고치기/ })
    .first()
    .click();
  talk('working', [ASKED, DOING]);
  const say = page.getByLabel('Moda에게 할 말');
  await say.fill(MORE);
  await page.getByRole('button', { name: '멈추고 바꾸기' }).waitFor();
  await page.getByRole('button', { name: '이어서 말하기' }).waitFor();
  if (process.env.OUT) await page.screenshot({ path: `${process.env.OUT}/app-write.png` });
  await say.press('Enter');
  await say.fill('100원 미만으로');
  await say.press('Alt+Enter');
  for (let i = 0; i < 60 && sends.length < 2; i++) await page.waitForTimeout(50);
  assert.deepEqual(
    sends.map((s) => [s.text, s.redirect ?? false]),
    [
      [MORE, false],
      ['100원 미만으로', true],
    ],
  );
  for (const step of STEPS) {
    works(step.state === 'done' ? 'done' : 'working');
    talk(step.state, step.lines);
    await page
      .locator('.me-say')
      .getByText(step.says[0] ?? '')
      .waitFor();
    assert.deepEqual(await page.locator('.me-say').allTextContents(), step.says);
    if (process.env.OUT) await page.screenshot({ path: `${process.env.OUT}/app-${step.name}.png` });
  }
  assert.deepEqual(errors, []);
});

test('O.D 대화창에도 같은 상태', { skip: !existsSync(path) }, async (t) => {
  const browser = await chromium.launch({ executablePath: path });
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport: { width: 680, height: 620 },
    deviceScaleFactor: scale,
  });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // 껍데기(Tauri)가 창에 주는 것만 흉내 낸다
  await page.addInitScript(`
    const heard = {};
    window.__TAURI__ = {
      core: { invoke: async () => {} },
      event: { listen: (name, f) => { heard[name] = f; } },
    };
    window.hub = (m) => heard.hub({ payload: JSON.stringify(m) });
    window.setPose = (p) => heard['buddy-pose']({ payload: p });
  `);
  await page.goto(pathToFileURL(join(__dirname, '../app/buddy.html')).href);
  const hub = (m: object) => page.evaluate(`hub(${JSON.stringify(m)})`);
  await hub({
    ...{ type: 'buddy', mood: 'work', title: '환불 고치기', doing: '', thought: '' },
    ...{ more: 0, chatId: CHAT },
  });
  await page.evaluate('setPose({ hover: true, left: true, up: true, chat: true, tall: 420 })');
  for (const { name, state, lines } of STEPS) {
    await hub({ type: 'talk', chatId: CHAT, state, lines, error: null, message: null });
    const want = { now: '곧 읽어요', read: '읽었어요', swap: '하던 데서 이어서 바꿔요' }[name];
    assert.deepEqual(await page.locator('#lines .me-say').allTextContents(), [want]);
    if (process.env.OUT) await page.screenshot({ path: `${process.env.OUT}/od-${name}.png` });
  }
  await hub({
    type: 'talk',
    chatId: CHAT,
    state: 'working',
    lines: [ASKED],
    error: null,
    message: null,
  });
  await page.locator('#text').fill(MORE);
  assert.equal(await page.locator('#go').textContent(), '이어서');
  assert.equal(await page.locator('#swap').textContent(), '바꾸기');
  if (process.env.OUT) await page.screenshot({ path: `${process.env.OUT}/od-write.png` });
  assert.deepEqual(errors, []);
});
