import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { AppBridge } from './app-bridge';
import type { AppCommands } from './app-commands';
import { AppPreview } from './app-preview';
import type { JobPress } from './ask/job-press';
import type { TrailStep } from './ask/work-trail';
import type { RunView } from './run-board';

// 화면과 코드를 한 작업에서 (docs/허브.md 5d-11장): 고르지 않고 시작해 화면에서 보다가, Moda가 폴더를 붙이면
// 같은 작업의 옆 칸에 화면과 바뀐 줄이 함께 보인다

const path = process.env.MOIDA_HUB_BROWSER ?? '/opt/pw-browsers/chromium';
const CHAT = '0193e000-0000-7000-8000-0000000000e4';
const FILE = 'src/orders/export.ts';
const TEXT = '쇼핑몰 관리자에서 주문 엑셀이 안 받아져. 고치고 영업팀 채팅방에 다 됐다고 알려줘';
const SCREEN = `<body style="margin:0;font:16px sans-serif;background:#fff;color:#1b1f27"><div style="background:#dfe3ea;padding:10px 14px">주문 관리</div>
<div style="padding:26px 30px"><h2>9월 주문 <button style="float:right;background:#1f5eff;color:#fff;border:0;border-radius:8px;padding:10px 16px">엑셀 받기</button></h2>
<p style="background:#e7f5ec;color:#1b7f3b;padding:12px;border-radius:8px">주문 312건을 받았습니다</p><p>#4821 드립 커피 세트</p><p>#4820 원두 1kg</p></div></body>`;

test('화면으로 시작 → 폴더가 붙으면 화면과 바뀐 줄을 함께 → 두 화면 고르기', {
  skip: !existsSync(path),
  timeout: 60_000,
}, async (t) => {
  const bridge = new AppBridge({ web: () => 'https://moida.test/' });
  const presses: JobPress[] = [];
  const line = (kind: string, at: number, text: string) => ({ kind, at, text });
  const job = (p: JobPress) => {
    presses.push(p);
    if (p.do !== 'code') return;
    const value =
      p.look.what === 'changes'
        ? {
            branch: 'moida/order-excel',
            files: [{ path: FILE, kind: 'modified', plus: 1, minus: 1, secret: false }],
            ...{ more: false, commits: [] },
          }
        : {
            lines: [
              line('same', 18, '    번호: order.id,'),
              line('cut', 19, '    배송일: order.shippedAt.toISOString(),'),
              line('add', 19, "    배송일: order.shippedAt?.toISOString() ?? '',"),
            ],
            ...{ more: false, why: null },
          };
    const got = { copy: null, refused: null, message: null, value };
    bridge.tell('jobCode', { chatId: CHAT, ...p.look, ...got });
  };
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
  const paint = await browser.newPage({ viewport: { width: 900, height: 560 } });
  await paint.setContent(SCREEN);
  const shot = `data:image/jpeg;base64,${(await paint.screenshot({ type: 'jpeg' })).toString('base64')}`;
  await paint.close();

  const at = (ago: number) => new Date(Date.now() - ago * 1000).toISOString();
  const grant = (id: string, hand: string, target: string) => ({
    ...{ id, hand, target, mode: 'write', localOff: false },
  });
  bridge.login('done', 'https://moida.test');
  bridge.status({
    ...{ name: '노트북', connected: true, hubId: CHAT, paused: false, running: 0, refused: null },
    ...{ waits: [], shares: [], asks: [], hands: ['files', 'shell', 'desktop'] },
    grants: [
      grant('g1', 'files', '/code/shop'),
      grant('g2', 'shell', '/code/shop'),
      grant('g3', 'desktop', ''),
    ],
  } as never);
  bridge.tell('seat', { side: 'right' } as never);
  bridge.tell('jobPlace', { folder: '/code/shop', copy: true });
  const works = (kind: 'desktop' | 'code') =>
    bridge.tell('works', {
      items: [
        {
          ...{ chatId: CHAT, title: '주문 엑셀이 안 받아져', from: 'app', state: 'working' },
          ...{
            ask: null,
            progress: null,
            doing: '',
            queued: false,
            rivals: false,
            at: at(0),
            kind,
          },
          place:
            kind === 'code'
              ? { dir: '/code/shop', copy: '/w/a', branch: 'moida/order-excel' }
              : null,
        } as never,
      ],
      ...{ loaded: true, error: null },
    });
  const says = [
    { kind: 'me', text: TEXT, at: at(100) },
    { kind: 'progress', text: '9월 주문에서만 실패해요', at: at(80) },
    { kind: 'progress', text: '배송일이 빈 주문에서 멈추는 것을 고쳤어요', at: at(40) },
    { kind: 'progress', text: '고친 화면에서 다시 받아 보는 중이에요', at: at(5) },
  ];
  const talk = (count: number) =>
    bridge.tell('job', {
      ...{ chatId: CHAT, state: 'working', error: null, message: null, live: null, spent: null },
      lines: says.slice(0, count),
    } as never);
  const step = (where: 'screen' | 'files', what: string, note: string, ago: number): TrailStep => ({
    ...{ where, what, note, state: 'done', at: at(ago) },
  });
  const steps = [
    step('screen', '관리자 화면에서 엑셀 받기 눌러 보기', 'Chrome', 95),
    step('files', '코드 고치기', 'export.ts 외 1개', 70),
    { ...step('screen', '고친 화면에서 다시 받기', 'Chrome', 20), state: 'now' as const },
  ];
  const trail = (count: number) =>
    bridge.tell('trail', { chatId: CHAT, steps: steps.slice(0, count), apps: ['Chrome'], shot });
  let acts: RunView['acts'] = [];
  const run = (chatId: string | null) =>
    bridge.run({
      ...{
        scriptId: 's1',
        goal: '고친 화면에서 다시 받기',
        by: null,
        chatId,
        where: 'screen',
        shot,
      },
      ...{ startedAt: at(0), steps: [{ label: '엑셀 받기 누르기', state: 'now' }], acts },
    });

  const page = await browser.newPage({
    ...{ bypassCSP: true, viewport: { width: 1560, height: 900 }, deviceScaleFactor: 2 },
  });
  page.setDefaultTimeout(5000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const save = async (name: string) => {
    if (!process.env.OUT) return;
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${process.env.OUT}/${name}.png` });
  };
  await page.goto(url);
  await page.getByText('무엇을 할까요?').waitFor();
  await page.getByLabel('Moda에게 할 말').fill(TEXT);
  await save('start');
  await page.getByRole('button', { name: '보내기' }).click();
  const sent = () => presses.find((p) => p.do === 'send');
  for (let i = 0; i < 40 && !sent(); i++) await page.waitForTimeout(50);
  const first = sent();
  assert.equal(first?.do === 'send' && `${first.place.kind}:${first.place.folder}`, 'desktop:null');

  // 폴더 없이: 지금 화면만
  works('desktop');
  trail(1);
  talk(2);
  const pane = page.getByRole('navigation', { name: '옆 칸' });
  await pane.getByRole('button', { name: '지금 화면' }).waitFor();
  await page.getByAltText('마지막으로 본 화면').waitFor();
  assert.equal(await page.getByRole('button', { name: '화면과 코드' }).count(), 0);

  acts = [
    { label: '등록 누르기', state: 'done' },
    { label: '구분에서 연차 고르기', state: 'done' },
    { label: '단위에서 오후 고르기', state: 'done' },
    { label: '날짜에 2027-01-06 쓰기', state: 'now' },
    { label: '임시 보관 누르기', state: 'next' },
    { label: '"임시 보관했습니다" 확인', state: 'next' },
  ];

  // 다른 작업이 쓰는 화면은 이 작업의 것으로 보이지 않는다
  run('0193e000-0000-7000-8000-0000000000e9');
  await page.waitForTimeout(100);
  assert.equal(await page.getByAltText('하는 중인 화면').count(), 0);
  assert.equal(await page.getByText('이어서 할 동작').count(), 0);

  // Moda가 폴더를 붙였다
  works('code');
  trail(3);
  talk(4);
  run(CHAT);
  await pane.getByRole('button', { name: '화면과 코드', exact: true }).waitFor();
  await page.getByAltText('하는 중인 화면').waitFor();
  await page.getByText('왼쪽 창은 계속 쓰셔도 돼요').waitFor();
  await page
    .getByRole('region', { name: `${FILE}의 바뀐 줄` })
    .getByText('?? ')
    .waitFor();
  const side = page.getByRole('region', { name: '이 작업의 순서' });
  await side.getByText('export.ts 외 1개 · 끝남').waitFor();
  await side.getByText('Chrome · 하는 중').waitFor();
  // 한 번에 이어서 하는 것들과 지금 어디까지 했는지
  await side.getByText('이어서 할 동작 6개').waitFor();
  assert.deepEqual(
    await side
      .locator('.trail-p i')
      .evaluateAll((all) => all.map((i) => i.getAttribute('aria-label'))),
    ['끝남', '끝남', '끝남', '하는 중', '남음', '남음'],
  );
  await page.getByText('보기 · 누르기').waitFor();
  await page.getByRole('button', { name: '한 일 3개' }).click();
  const marks = await page.locator('.did-at').allTextContents();
  assert.deepEqual(marks, ['화면', '코드', '화면']);
  await save('both');
  acts = acts.slice(0, 1);
  run(CHAT);
  await side.getByText('이어서 할 동작').waitFor({ state: 'detached' });

  // 개발 서버도 켜져 있으면 위의 화면을 고른다
  bridge.tell('jobLive', {
    ...{ chatId: CHAT, copy: null, ready: true, open: false, url: 'http://localhost:5173/' },
    ...{ size: 'desk', busy: null, error: null, dialog: null, problems: [] },
  } as never);
  const views = page.getByRole('group', { name: '볼 화면' });
  await views.getByRole('button', { name: '개발 화면' }).click();
  await page.getByLabel('주소').waitFor();
  assert.ok(await page.getByRole('region', { name: `${FILE}의 바뀐 줄` }).isVisible());
  await views.getByRole('button', { name: '지금 화면' }).click();
  await page.getByAltText('하는 중인 화면').waitFor();

  await page.setViewportSize({ width: 860, height: 800 });
  await save('narrow');
  assert.deepEqual(errors, []);
});
