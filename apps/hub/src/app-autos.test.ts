import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { AppBridge } from './app-bridge';
import type { AppCommands } from './app-commands';
import { AppPreview } from './app-preview';
import type { HeldItem } from './auto/held-sends';
import type { AutoItem, AutoRun } from './auto/hub-autos';

// 자동화 화면 (docs/허브.md 8r장): 목록 · 지난 실행 · 보내기 직전에 멈춰 둔 일 · 켤 때 켜기

const path = process.env.MOIDA_HUB_BROWSER ?? '/opt/pw-browsers/chromium';
const id = (n: number) => `0193e000-0000-7000-8000-0000000000${n}`;
const REPORT = id(10);
const at = (days: number, hour: number, minute = 0) => {
  const d = new Date();
  d.setDate(d.getDate() - days);
  d.setHours(hour, minute, 0, 0);
  return d.toISOString();
};
const run = (slot: string, outcome: string, note = ''): AutoRun => ({ slot, outcome, note });
const auto = (n: number, title: string, more: Partial<AutoItem>): AutoItem => ({
  ...{ id: id(n), version: 3, title, instruction: title, enabled: true, trigger: 'time' },
  ...{ mode: 'daily', atMinute: 540, weekdays: [1, 2, 3, 4, 5], everyHours: null, doing: null },
  ...{ everyMinutes: null, runAt: null, graceMinutes: 1440, nextAt: null, lateFrom: null },
  ...{ chatId: null, runs: [] },
  ...more,
});

test('자동화를 보고 끄고 말로 바꾸고, 멈춰 둔 보내기를 한 번 누른다', {
  skip: !existsSync(path),
}, async (t) => {
  const sent: string[] = [];
  const bridge = new AppBridge({ web: (hub) => `https://moida.test/${hub}` });
  const known: Partial<AppCommands> = {
    auto: (p) => sent.push(`auto:${p.do}:${p.id}:${p.version}`),
    held: (p) => sent.push(`held:${p.do}:${p.id}`),
    startup: (on) => sent.push(`startup:${on}`),
    job: (p) => p.do === 'send' && sent.push(`say:${p.text}`),
  };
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
  const shoot = await browser.newPage({ viewport: { width: 900, height: 560 } });
  await shoot.setContent(`<body style="margin:0;font:16px sans-serif;background:#fff;color:#1b1f27">
    <div style="background:#2f5fd0;color:#fff;padding:12px 16px">회사 업무</div>
    <div style="padding:22px 28px;line-height:2.3"><h2 style="margin:0">주간 보고 쓰기</h2>
    받는 사람 <input value="팀장"><br>제목 <input style="width:320px" value="12월 5주 주간 보고"><br>
    <textarea style="width:620px;height:210px">1. 주문 엑셀 받기 오류 고침</textarea><br><button>보내기</button></div>`);
  const jpeg = await shoot.screenshot({ type: 'jpeg' });
  await shoot.close();
  const photo = `data:image/jpeg;base64,${jpeg.toString('base64')}`;

  const page = await browser.newPage({
    ...{ viewport: { width: 1560, height: 900 }, deviceScaleFactor: process.env.OUT ? 2 : 1 },
  });
  page.setDefaultTimeout(5000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const save = async (name: string) => {
    if (process.env.OUT) await page.screenshot({ path: `${process.env.OUT}/${name}.png` });
  };
  const heard = async (line: string) => {
    for (let i = 0; i < 100 && !sent.includes(line); i++) await page.waitForTimeout(20);
    assert.ok(sent.includes(line), `${line} ← ${sent.join(' ')}`);
  };

  bridge.login('done', 'https://moida.test');
  bridge.status({
    ...{ name: '노트북', connected: true, hubId: id(99), paused: false, running: 0 },
    ...{ refused: null, waits: [], shares: [], asks: [], hands: ['desktop'], grants: [] },
  });
  bridge.tell('works', { items: [], loaded: true, error: null });
  await page.goto(url);
  await page.getByText('무엇을 할까요?').waitFor();
  const rail = page.getByRole('navigation', { name: '메뉴' });
  assert.equal(await rail.getByRole('button', { name: '자동화' }).count(), 0, '옛 서버 · 팀원');

  const autos = (items: AutoItem[]) =>
    bridge.tell('autos', { can: true, items, busy: null, error: null });
  bridge.tell('startup', { on: false, can: true, error: null });
  autos([]);
  await rail.getByRole('button', { name: '자동화' }).click();
  await page.getByText('정해 둔 때에 저절로 해요').waitFor();
  await save('auto-none');

  const list = [
    auto(20, '주간 보고 초안', {
      instruction: '이번 주에 한 일을 모아 업무 사이트에 주간 보고를 써 둬요',
      ...{ chatId: REPORT, atMinute: 1020, weekdays: [5] },
      runs: [
        run(at(0, 17), 'held', '"보내기" 누르기 직전'),
        run(at(7, 17), 'done', '보고를 올렸어요'),
        run(at(14, 17), 'skipped', '컴퓨터가 24시간 넘게 꺼져 있었어요'),
      ],
    }),
    auto(21, '새 공지 정리', { runs: [run(at(0, 9, 2), 'nothing', '새 공지 없음')] }),
    auto(22, '주문 확인', { mode: 'hourly', everyHours: 2, doing: 'running', chatId: id(11) }),
    auto(23, '월말 비용 표 받기', { enabled: false, runs: [run(at(31, 9), 'done', '받았어요')] }),
  ];
  autos(list);
  const held: HeldItem = {
    ...{ id: id(30), chatId: REPORT, at: at(0, 17, 3), title: '"보내기" 누르기', direct: true },
    fields: [
      { label: '받는 사람', value: '팀장' },
      { label: '제목', value: '12월 5주 주간 보고' },
    ],
    ...{ photo, kind: 'send', state: 'held', error: null },
  };
  bridge.tell('held', { items: [held] });
  await page.getByRole('heading', { name: '주간 보고 초안' }).waitFor();
  await page.getByText('매주 금요일 17:00').waitFor();
  await page.getByAltText('멈춘 화면').waitFor();
  await page.getByText('컴퓨터가 24시간 넘게 꺼져 있었어요').waitFor();
  const card = page.getByRole('group', { name: '보내기 직전까지 해 두었어요' });
  await card.getByRole('button', { name: '보내기' }).click();
  await heard(`held:send:${held.id}`);
  await save('auto-list');
  bridge.tell('held', { items: [{ ...held, state: 'pressing' }] });
  await card.getByText('확인하고 누르는 중이에요').waitFor();
  assert.equal(await card.getByRole('button').count(), 0, '두 번 누를 수 없다');

  await page.getByRole('switch', { name: '컴퓨터를 켤 때 Moida도 켜기' }).click();
  await heard('startup:true');
  await page.getByRole('button', { name: '끄기', exact: true }).click();
  await heard(`auto:off:${id(20)}:3`);
  await page.getByRole('button', { name: /새 공지 정리/ }).click();
  await page.getByRole('button', { name: '지금 한 번' }).click();
  await heard(`auto:run:${id(21)}:3`);

  await page.getByRole('button', { name: /주간 보고 초안/ }).click();
  await page.getByLabel('말로 바꾸기').pressSequentially('목요일로 바꿔 줘');
  autos(list);
  await page.keyboard.press('Enter');
  await heard('say:자동화 "주간 보고 초안": 목요일로 바꿔 줘');

  bridge.tell('held', { items: [{ ...held, kind: 'unlock', direct: false, photo: null }] });
  await rail.getByRole('button', { name: /알림/ }).click();
  await page.getByText('잠금을 풀면 저절로 이어서 해요').waitFor();
  await save('auto-notice');
  bridge.tell('autos', { can: false, items: [], busy: null, error: null });
  await rail.getByRole('button', { name: '자동화' }).waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
});
