import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { request } from 'node:http';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { AppBridge } from './app-bridge';
import type { AppCommands } from './app-commands';
import { AppPreview } from './app-preview';
import type { HubStatus } from './hub-status';

// 개발용 앱 화면 서버: 막는 것(Host · 토큰 · Origin)은 http로, 그리는 것 · 누르는 것은 진짜 Chromium으로.
// 브라우저가 없는 곳에서는 화면 시험만 건너뛴다

const path = process.env.MOIDA_HUB_BROWSER ?? '/opt/pw-browsers/chromium';
const exe = existsSync(path) ? { executablePath: path } : null;
const log: string[] = [];
const commands: AppCommands = {
  pause: (p) => log.push(`pause:${p}`),
  grantOff: (id) => log.push(`grantOff:${id}`),
  grantAnswer: (id: string, ok: boolean) => log.push(`grantAnswer:${id}:${ok}`),
  stop: (id) => log.push(`stop:${id}`),
  watch: (open) => log.push(`watch:${open}`),
  quit: () => log.push('quit'),
  login: (site) => log.push(`login:${site}`),
  logout: () => log.push('logout'),
  procStop: (id) => log.push(`procStop:${id}`),
  undo: (id) => log.push(`undo:${id}`),
  osPermAsk: () => log.push('osPermAsk'),
  osPermReset: () => log.push('osPermReset'),
  osPermOpen: () => {},
  sessionsScan: () => log.push('sessionsScan'),
  sessionsImport: () => log.push('sessionsImport'),
  sessionsAuto: () => log.push('sessionsAuto'),
  skipLook: () => log.push('skipLook'),
  skipFolder: (path, on) => log.push(`skipFolder:${path}:${on}`),
  claudeLogin: (token) => log.push(`claudeLogin:${token}`),
  setup: (step) => log.push(`setup:${JSON.stringify(step)}`),
  share: () => log.push('share'),
  handoff: (tools) => log.push(`handoff:${tools.join('+')}`),
  mask: (on) => log.push(`mask:${on}`),
  direct: (on) => log.push(`direct:${on}`),
  overlapOk: (id) => log.push(`overlapOk:${id}`),
  page: (on) => log.push(`page:${on}`),
  seat: (side: string | null) => log.push(`seat ${side}`),
  sheetOff: (id) => log.push(`sheetOff:${id}`),
  labelOff: (id) => log.push(`labelOff:${id}`),
  mapOff: (id) => log.push(`mapOff:${id}`),
  siteApiOff: (id) => log.push(`siteApiOff:${id}`),
  siteFlow: (id, on) => log.push(`siteFlow:${id}:${on}`),
  shareMark: (at) => log.push(`shareMark:${at.mark}`),
  ask: (text, redirect) => log.push(`ask:${text}${redirect ? ':redirect' : ''}`),
  photo: (p) => log.push(`photo:${p.do}:${p.id}`),
  askNew: () => log.push('askNew'),
  halt: (reason) => log.push(`halt:${reason}`),
  preview: (on) => log.push(`preview:${on}`),
  web: (chatId) => log.push(chatId ? `web:${chatId}` : 'web'),
  works: (open) => log.push(`works:${open}`),
  workStop: (chatId) => log.push(`workStop:${chatId}`),
  job: (press) => log.push(`job:${JSON.stringify(press)}`),
  github: (press) => log.push(`github:${JSON.stringify(press)}`),
  todo: (press) => log.push(`todo:${JSON.stringify(press)}`),
  held: (press) => log.push(`held:${press.do}:${press.id}`),
  auto: (press) => log.push(`auto:${JSON.stringify(press)}`),
  startup: (on) => log.push(`startup:${on}`),
  connect: (press) => log.push(`connect:${JSON.stringify(press)}`),
  walk: (press) => log.push(`walk:${JSON.stringify(press)}`),
  teach: (press) => log.push(`teach:${JSON.stringify(press)}`),
  answer: (id, send, text) => log.push(`answer:${id}:${send}:${text}`),
  watchOff: (id) => log.push(`watchOff:${id}`),
  buddyHide: () => log.push('buddyHide'),
  buddyPrefs: (c) => log.push(`buddyPrefs:${JSON.stringify(c)}`),
};
const GRANT = '0193e000-0000-7000-8000-0000000000a1';
const STATUS: HubStatus = {
  name: '회사 노트북',
  connected: true,
  hubId: '0193e000-0000-7000-8000-0000000000cc',
  paused: false,
  running: 1,
  refused: null,
  waits: [],
  shares: [],
  asks: [],
  hands: ['browser'],
  grants: [{ id: GRANT, hand: 'browser', target: 'mail.corp.com', mode: 'write', localOff: false }],
};
let bridge: AppBridge;
let app: AppPreview;
let url = '';

before(async () => {
  bridge = new AppBridge({ web: (id) => `https://moida.test/admin/hubs?hub=${id}` });
  app = new AppPreview(bridge, commands);
  url = await app.listen();
});
after(() => app.close());

function call(
  path: string,
  init: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<number> {
  const u = new URL(path, app.origin);
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: u.hostname,
        port: u.port,
        path: u.pathname + u.search,
        method: init.method ?? 'GET',
        headers: init.headers,
      },
      (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
        res.destroy();
      },
    );
    req.on('error', reject);
    req.end(init.body);
  });
}

const json = { 'content-type': 'application/json' };

test('막는 것: 다른 Host · 토큰 없는 사건 · 토큰이나 Origin이 틀린 보내기', async () => {
  assert.equal(await call('/'), 200);
  assert.equal(await call('/', { headers: { host: 'evil.test' } }), 403);
  assert.equal(await call('/events?t=wrong'), 403);
  assert.equal(await call('/secret.txt'), 404);
  const body = '{"type":"quit"}';
  assert.equal(
    await call('/send', { method: 'POST', headers: { ...json, origin: app.origin }, body }),
    403,
  );
  assert.equal(
    await call('/send', {
      method: 'POST',
      headers: { ...json, origin: 'http://evil.test', 'x-hub-token': app.token },
      body,
    }),
    403,
  );
  assert.equal(
    await call('/send', {
      method: 'POST',
      headers: { origin: app.origin, 'x-hub-token': app.token },
      body,
    }),
    415,
  );
  assert.ok(!log.includes('quit'));
  assert.equal(
    await call('/send', {
      method: 'POST',
      headers: { ...json, origin: app.origin, 'x-hub-token': app.token },
      body: '{"type":"pause","paused":true}',
    }),
    204,
  );
  assert.ok(log.includes('pause:true'));
});

test('화면: 일하는 중 → 확인 막기 → 권한 끄기', { skip: !exe }, async () => {
  const browser = await chromium.launch({ executablePath: exe?.executablePath });
  try {
    const page = await browser.newPage({ viewport: { width: 1400, height: 860 } });
    bridge.status(STATUS);
    bridge.run({
      scriptId: 's1',
      goal: '경비 보고 보내기',
      startedAt: new Date().toISOString(),
      steps: [
        { label: 'mail.corp.com 열기', state: 'done' },
        { label: "'보내기' 누르기", state: 'now' },
      ],
      by: null,
      chatId: null,
      where: 'screen',
      acts: [],
      shot: null,
    });
    bridge.today([
      { at: new Date().toISOString(), goal: '영수증 정리', by: null, outcome: 'done' },
    ]);
    await page.goto(url);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page
      .getByRole('navigation', { name: '작업 목록' })
      .getByRole('button', { name: '새 작업', exact: true })
      .click();
    await page.getByText('경비 보고 보내기').waitFor();
    await page.getByText('일하는 중', { exact: false }).first().waitFor();
    await page.getByRole('button', { name: '한 동작' }).click();
    assert.ok(await page.getByText('영수증 정리').isVisible());
    await page.getByRole('button', { name: '화면', exact: true }).click();
    assert.ok(log.includes('works:true'), '창이 보이는 동안만 서버에 묻는다');

    const answer = bridge.ask({
      hand: 'browser',
      verb: 'press',
      what: '"보내기" 누르기',
      target: 'mail.corp.com',
      goal: '경비 보고 보내기',
      aim: '부탁받은 경비 보고를 내기',
    });
    await page.getByRole('alertdialog').waitFor();
    assert.ok(await page.getByText('부탁받은 경비 보고를 내기').isVisible());
    assert.equal(await page.getByText('undefined').count(), 0);
    // 링과 글은 한 줄에 나란히 있다
    const ring = await page.locator('.ask .ring').boundingBox();
    const title = await page.locator('.ask .h2').boundingBox();
    assert.ok(ring && title && title.x > ring.x + ring.width);
    assert.ok(await page.getByText('"보내기" 누르기').isVisible());
    await page.getByRole('button', { name: '막기' }).click();
    assert.equal(await answer, false);
    await page.getByRole('alertdialog').waitFor({ state: 'detached' });

    // 답장 지켜보기 (V5b): 고치던 글은 다시 그려도 남고, 고친 글이 나간다
    const watch = {
      id: 'w1',
      app: '카카오톡',
      partner: '김민준',
      state: 'drafted',
      reason: null,
      replies: 1,
      max: 10,
      until: new Date(Date.now() + 3_600_000).toISOString(),
      draft: { id: 'd1', text: '내일 드릴게요', error: null, said: ['자료 언제 돼요?'] },
    };
    bridge.watches([watch]);
    const input = page.getByLabel('보낼 답');
    await input.waitFor();
    assert.ok(await page.getByText('자료 언제 돼요?').isVisible());
    await input.fill('내일 오전에 드릴게요');
    bridge.watches([{ ...watch, draft: { ...watch.draft, error: '창이 최소화돼 있어요' } }]);
    await page.getByRole('alert').waitFor();
    assert.equal(await input.inputValue(), '내일 오전에 드릴게요');
    if (process.env.HUB_SHOT) await page.screenshot({ path: process.env.HUB_SHOT });
    await page.locator('.card.ask').getByRole('button', { name: '보내기', exact: true }).click();
    for (let i = 0; i < 20 && !log.some((l) => l.startsWith('answer:')); i++)
      await page.waitForTimeout(50);
    assert.ok(log.includes('answer:d1:true:내일 오전에 드릴게요'));
    bridge.watches([]);
    await input.waitFor({ state: 'detached' });

    await page.getByRole('button', { name: '설정', exact: true }).click();
    await page.getByRole('tab', { name: '권한' }).click();
    await page.getByRole('switch').first().click();
    await page.waitForFunction(() => true);
    for (let i = 0; i < 20 && !log.includes(`grantOff:${GRANT}`); i++)
      await page.waitForTimeout(50);
    assert.ok(log.includes(`grantOff:${GRANT}`));

    // 밝은 화면은 다시 그려도, 창을 다시 열어도 남는다
    const theme = () => page.evaluate('document.documentElement.dataset.theme');
    assert.equal(await theme(), 'dark');
    await page.getByRole('tab', { name: '화면' }).click();
    await page.getByRole('switch', { name: '밝은 화면' }).click();
    assert.equal(await theme(), 'light');
    await page.reload();
    await page.getByRole('button', { name: '작업', exact: true }).waitFor();
    assert.equal(await theme(), 'light');

    await page
      .getByRole('navigation', { name: '작업 목록' })
      .getByRole('button', { name: '새 작업', exact: true })
      .click();
    await page.getByRole('button', { name: '이 컴퓨터에서 손 떼기' }).click();
    for (let i = 0; i < 20 && !log.includes('stop:s1'); i++) await page.waitForTimeout(50);
    assert.ok(log.includes('stop:s1'));
    assert.ok(log.includes('watch:true'));
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test('할 일 카드: 보이는 것 · 시작 · 폴더 적기 · 끝냄 · 되돌리기 (8q장)', {
  skip: !exe,
}, async () => {
  const browser = await chromium.launch({ executablePath: exe?.executablePath });
  const id = (n: number) => `0193e000-0000-7000-8000-0000000000b${n}`;
  const card = (n: number, more: object = {}) => ({
    id: id(n),
    version: 1,
    title: `할 일 ${n}`,
    detail: '만료된 쿠폰이면 결제 전에 알린다',
    notes: ['월요일까지'],
    sources: ['김서연 · 쿠폰 문의'],
    places: ['src/coupon.ts:12'],
    folder: '/code/shop',
    copy: true,
    stage: 'ready' as const,
    chatId: null,
    ...more,
  });
  const none = { busy: null, dropped: null, error: null };
  const pressed = async (want: object) => {
    const line = `todo:${JSON.stringify(want)}`;
    for (let i = 0; i < 40 && !log.includes(line); i++) await new Promise((r) => setTimeout(r, 50));
    assert.ok(log.includes(line), log.filter((l) => l.startsWith('todo:')).join(' '));
  };
  try {
    const page = await browser.newPage({ viewport: { width: 1400, height: 860 } });
    bridge.status({ ...STATUS, asks: [] });
    const items = [card(1), card(2, { folder: null, copy: null }), card(3), card(4)];
    bridge.tell('todos', {
      items: [...items, card(5, { stage: 'check', chatId: id(9) })],
      ...none,
    });
    await page.goto(url);
    await page.getByRole('button', { name: /^할 일/ }).click();
    const first = page.getByRole('group', { name: '할 일 1' });
    for (const text of ['김서연 · 쿠폰 문의', '월요일까지', 'src/coupon.ts:12'])
      assert.ok(await first.getByText(text).isVisible(), text);
    assert.ok(await first.getByText('저장소의 사본에서 해요').isVisible());
    await first.getByRole('button', { name: '시작' }).click();
    await pressed({ do: 'start', id: id(1), version: 1, folder: null });

    // 치던 폴더는 목록을 다시 받아도 남는다
    const second = page.getByRole('group', { name: '할 일 2' });
    await second.getByLabel('일할 폴더').fill('/code/other');
    bridge.tell('todos', {
      items: [...items, card(5, { stage: 'check', chatId: id(9) })],
      ...none,
    });
    await page.waitForTimeout(100);
    assert.equal(await second.getByLabel('일할 폴더').inputValue(), '/code/other');
    await second.getByRole('button', { name: '시작' }).click();
    await pressed({ do: 'start', id: id(2), version: 1, folder: '/code/other' });

    assert.equal(await page.getByRole('group', { name: '할 일 4' }).count(), 0);
    await page.getByRole('button', { name: '1장 더 보기' }).click();
    assert.ok(await page.getByRole('group', { name: '할 일 4' }).isVisible());
    await page.getByRole('button', { name: '끝냄' }).click();
    await pressed({ do: 'finish', id: id(5), version: 1 });

    const dropped = { id: id(3), version: 2, title: '할 일 3' };
    bridge.tell('todos', { items: [card(1, { copy: null })], ...none, dropped });
    await page.getByRole('button', { name: '되돌리기', exact: true }).click();
    await pressed({ do: 'reopen', id: id(3), version: 2 });
    assert.ok(await first.getByRole('button', { name: '시작' }).isDisabled(), '볼 수 없는 폴더');

    bridge.tell('todos', { items: [card(1)], ...none, busy: id(1) });
    await first.getByRole('button', { name: '보내는 중' }).waitFor();
    assert.ok(await first.getByRole('button', { name: '안 함' }).isDisabled());
  } finally {
    bridge.tell('todos', { items: [], ...none });
    await browser.close();
  }
});

test('작업: 고르지 않고 시작 · 폴더와 사본을 골라 시작 · 다른 작업 열기 · 쓰던 글 (5d-2장)', {
  skip: !exe,
}, async () => {
  const browser = await chromium.launch({ executablePath: exe?.executablePath });
  const id = (n: number) => `0193e000-0000-7000-8000-0000000000c${n}`;
  const talk = (chatId: string | null, state: string, text = '') =>
    bridge.tell('job', {
      chatId,
      state: state as never,
      lines: text ? [{ kind: 'final' as never, text, at: new Date().toISOString() }] : [],
      error: null,
      message: null,
      live: null,
      spent: null,
    });
  const item = (n: number, more: object) => ({
    chatId: id(n),
    title: `작업 ${n}`,
    from: 'app' as const,
    state: 'working' as const,
    ask: null,
    progress: null,
    doing: '',
    kind: 'code' as const,
    place: null,
    queued: false,
    rivals: false,
    at: new Date().toISOString(),
    ...more,
  });
  const pressed = async (want: object) => {
    const line = `job:${JSON.stringify(want)}`;
    for (let i = 0; i < 40 && !log.includes(line); i++) await new Promise((r) => setTimeout(r, 50));
    assert.ok(log.includes(line), log.filter((l) => l.startsWith('job:')).join(' '));
  };
  try {
    const page = await browser.newPage({ viewport: { width: 1400, height: 860 } });
    const grant = (n: number, hand: string, target: string) =>
      ({ id: id(n), hand, target, mode: 'write', localOff: false }) as HubStatus['grants'][number];
    bridge.run(null);
    bridge.status({
      ...STATUS,
      grants: [grant(1, 'files', '/src/app'), grant(2, 'shell', '/src'), grant(3, 'files', '/doc')],
    });
    talk(null, 'idle');
    const place = { dir: '/src/app', copy: '/w/a', branch: 'moida/1229-aaaa' };
    bridge.tell('works', {
      items: [
        item(4, { place }),
        item(5, { kind: 'desktop', queued: true }),
        item(6, { kind: 'desktop', from: 'web', state: 'done' }),
      ],
      loaded: true,
      error: null,
    });
    await page.goto(url);
    const input = page.getByLabel('Moda에게 할 말');
    // 고르지 않으면 폴더를 묻지도 보내지도 않는다
    await page.getByText('폴더는 필요하면 Moda가 골라요').waitFor({ state: 'attached' });
    await input.fill('화면에서 나는 오류 고쳐줘');
    await page.getByRole('button', { name: '보내기' }).click();
    const free = { kind: 'desktop', folder: null, copy: false, rivals: [] };
    await pressed({
      ...{ do: 'send', text: '화면에서 나는 오류 고쳐줘', said: null, redirect: false },
      ...{ place: free, more: { photos: [], tune: null } },
    });
    assert.ok(!log.some((l) => l.includes('"do":"look"')));

    await page.getByLabel('작업할 폴더').selectOption('/src/app');
    await pressed({ do: 'look', folder: '/src/app' });
    bridge.tell('jobPlace', { folder: '/src/app', copy: true });
    await page.getByRole('button', { name: '사본에서' }).waitFor();
    await input.fill('로그인 고쳐줘');
    await page.getByRole('button', { name: '보내기' }).click();
    const sent = { do: 'send', text: '로그인 고쳐줘', said: null, redirect: false };
    const there = { kind: 'code', folder: '/src/app', copy: true, rivals: [] };
    await pressed({ ...sent, place: there, more: { photos: [], tune: null } });

    // 셸을 주지 않은 폴더는 시작하기 전에 알린다
    await page.getByLabel('작업할 폴더').selectOption('/doc');
    await page.getByText('파일만 허용한 폴더예요', { exact: false }).waitFor();

    // 쓰다 만 글은 그 작업에 남는다
    await input.fill('쓰다 만 글');
    await page.getByRole('button', { name: /^작업 4/ }).click();
    await pressed({ do: 'open', chatId: id(4) });
    talk(id(4), 'working', '| 파일 | 줄 |\n|---|---|\n| a.ts | 3 |');
    await page.getByRole('cell', { name: 'a.ts' }).waitFor();
    assert.equal(await input.inputValue(), '');

    // 바뀐 줄과 파일: 묻고, 받은 것을 옆 칸에 보인다. 글은 글로만 그린다
    const see = async (what: string, path: string, value: object | null, refused?: string) => {
      await pressed({ do: 'code', chatId: id(4), copy: null, look: { what, path } });
      const said = { refused: refused ?? null, message: null, value: value as never };
      bridge.tell('jobCode', { chatId: id(4), copy: null, what: what as never, path, ...said });
    };
    const file = { path: 'src/a.ts', kind: 'modified', plus: 1, minus: 1, secret: false };
    const files = [file, { ...file, path: '.env', secret: true, plus: null, minus: null }];
    await see('changes', '', {
      branch: 'moida/1229-aaaa',
      files,
      more: false,
      commits: ['첫 커밋'],
    });
    const line = (kind: string, text: string) => ({ kind, at: 1, text });
    const lines = [line('cut', 'const a = 1;'), line('add', '<img src=x onerror=alert(1)>')];
    await see('lines', 'src/a.ts', { lines, more: false, why: null });
    const diff = page.getByRole('region', { name: 'src/a.ts의 바뀐 줄' });
    await diff.getByText('<img src=x onerror=').waitFor();
    assert.equal(await diff.locator('img').count(), 0);
    assert.ok(await page.getByText('첫 커밋').isVisible());
    assert.ok(
      !log.some((l) => l.includes('"what":"lines","path":".env"')),
      '비밀 파일은 묻지 않는다',
    );
    // 같은 파일을 고치는 다른 세션 (5p-6장): 카드 · 목록의 수 · 바뀐 파일 줄. 알겠어요는 카드만 치운다
    const twin = {
      ...{
        id: 'pair-1',
        session: null,
        chatId: id(4),
        who: '지은도 고치는 중',
        computer: '지은 맥북',
      },
      title: '지은의 Codex도 a.ts 파일을 고치고 있어요',
      risk: '합칠 때 충돌할 수 있어요',
      files: ['src/a.ts'],
      at: new Date(Date.now() - 180_000).toISOString(),
    };
    bridge.tell('overlaps', { items: [{ ...twin, seen: false, told: true }] });
    await page.getByText('Moda에게도 알렸어요').waitFor();
    await page.getByText('지은 맥북 · 3분 전 · 합칠 때 충돌할 수 있어요').waitFor();
    await page.getByRole('button', { name: /^작업 4.*같은 파일 1개/ }).waitFor();
    await page.getByRole('button', { name: /지은도 고치는 중/ }).waitFor();
    await page.getByRole('button', { name: '바뀐 줄 보기' }).click();
    assert.ok(await diff.isVisible());
    await page.getByRole('button', { name: '알겠어요' }).click();
    for (let i = 0; i < 40 && !log.includes('overlapOk:pair-1'); i++) await page.waitForTimeout(50);
    assert.ok(log.includes('overlapOk:pair-1'), log.slice(-5).join(' '));
    bridge.tell('overlaps', { items: [{ ...twin, seen: true, told: true }] });
    await page.getByText('지은 맥북', { exact: false }).waitFor({ state: 'detached' });
    await page.getByRole('button', { name: /^작업 4.*같은 파일 1개/ }).waitFor();
    bridge.tell('overlaps', { items: [] });
    // 화면 탭: 전후 사진과 문제, 다시 찍기 (5d-3장)
    const pane = page.getByRole('navigation', { name: '옆 칸' });
    await pane.getByRole('button', { name: '전후 사진', exact: true }).click();
    await pressed({ do: 'shots', chatId: id(4), path: null, again: false });
    const pic = {
      path: '/login',
      height: 844,
      at: new Date().toISOString(),
      status: 200,
      more: false,
    };
    const none = { ...pic, wide: 0, errors: [], blocked: 0, note: null, image: '' };
    const shots = [
      { ...none, width: 390, side: 'before' as const, wide: 184, note: '버튼이 칸을 넘음' },
      { ...none, width: 390, side: 'after' as const, blocked: 2 },
    ];
    const at = { chatId: id(4), paths: ['/', '/login'], path: '/login', busy: false, error: null };
    bridge.tell('jobShots', { ...at, url: 'http://localhost:3000/login', shots });
    await page.getByText('버튼이 칸을 넘음 · 옆으로 184px 넘침').waitFor();
    assert.equal(await page.getByRole('img', { name: '고친 뒤 /login 390' }).count(), 1);
    await page.getByRole('button', { name: '다시 찍기' }).click();
    await pressed({ do: 'shots', chatId: id(4), path: '/login', again: true });
    await page.getByLabel('페이지').selectOption('/');
    await pressed({ do: 'shots', chatId: id(4), path: '/', again: false });
    bridge.tell('jobShots', { ...at, url: null, shots });
    await page.getByRole('button', { name: '브라우저로 열기', disabled: true }).waitFor();

    await page.getByRole('button', { name: '파일', exact: true }).click();
    const entry = (path: string, type: string) => ({ path, type, secret: path === '.env' });
    await see('tree', '', { entries: [entry('src', 'dir'), entry('.env', 'file')], more: false });
    const side = page.getByRole('complementary', { name: '작업의 자리' });
    assert.ok(await side.getByRole('button', { name: '.env' }).isDisabled());
    await page.getByRole('button', { name: 'src', exact: true }).click();
    await see('tree', 'src', { entries: [entry('src/b.ts', 'file')], more: false });
    await page.getByRole('button', { name: 'b.ts', exact: true }).click();
    await see('read', 'src/b.ts', null, 'not_granted');
    await page.getByText('파일 쓰기를 허용한 폴더가 아니에요').waitFor();
    await page.getByRole('button', { name: '폴더 열기' }).click();
    await pressed({ do: 'folder', chatId: id(4) });
    await page.getByRole('button', { name: '새 탭' }).click();
    talk(null, 'idle');
    assert.equal(await input.inputValue(), '쓰다 만 글');

    // 연 작업은 탭으로 남고, 닫은 작업의 늦은 소식은 새 작업 탭을 차지하지 않는다
    const tabs = page.getByRole('navigation', { name: '연 작업' });
    await tabs.getByRole('button', { name: '작업 4', exact: true }).waitFor();
    await tabs.getByRole('button', { name: '작업 4 닫기' }).click();
    talk(id(4), 'done', '늦게 온 답');
    await page.waitForTimeout(100);
    assert.equal(await page.getByText('늦게 온 답').count(), 0);

    // 데스크톱: 차례를 기다리는 일과, 웹에서 연 일은 보기만
    await page.getByText('앞의 일이 끝나면 시작해요').waitFor();
    await page.getByRole('button', { name: /^작업 6/ }).click();
    talk(id(6), 'done', '다 했어요');
    await page.getByText('이어서 말하기는 웹에서 해요', { exact: false }).waitFor();
    assert.equal(await input.count(), 0);
  } finally {
    await browser.close();
  }
});
