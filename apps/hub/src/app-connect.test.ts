import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { type TestContext, test } from 'node:test';
import { chromium } from 'playwright-core';
import { AppBridge } from './app-bridge';
import type { AppCommands } from './app-commands';
import { AppPreview } from './app-preview';
import type { ConnectsView, ConnectWay } from './connect/hub-connects';
import type { WalksView } from './walk/hub-walks';

// 연결 화면 (docs/MCP.md 13장): 서비스 · 사이트 목록, 찾기, 사이트 더하기와 빼기. 서비스 더하기는 웹으로

const path = process.env.MOIDA_HUB_BROWSER ?? '/opt/pw-browsers/chromium';
const id = (n: number) => `0193e000-0000-7000-8000-0000000000${n}`;
const site = (n: number, name: string, host: string, reads: string[], watch: number | null) => ({
  ...{ id: id(n), name, url: `https://${host}/`, site: host, reads, watchMinutes: watch },
});
const way = (title: string, more: Partial<ConnectWay>): ConnectWay => ({
  ...{ title, does: '', publisher: 'atlassian.com', official: true, login: 'oauth', added: false },
  ...more,
});
const LIST: ConnectsView = {
  ...{ can: true, canAdd: true, asked: null, found: null, busy: false, error: null },
  ...{ picks: [], kinds: [], shelf: [] },
  services: [
    { id: id(20), title: 'Notion', kind: 'mcp', state: 'ready', tools: 12, held: 0 },
    { id: id(21), title: 'Jira · Confluence', kind: 'mcp', state: 'login', tools: 22, held: 2 },
    { id: id(22), title: '날씨', kind: 'api', state: 'ready', tools: 1, held: 0 },
  ],
  sites: [
    site(30, '회사 그룹웨어', 'gw.example.com', ['쪽지함', '결재함', '게시판'], 10),
    site(31, '쇼핑몰 관리자', 'shop.example.com', ['주문 목록'], null),
    site(32, '인사 시스템', 'hr.example.com', [], null),
  ],
};

async function opened(t: TestContext) {
  const sent: string[] = [];
  const bridge = new AppBridge({ web: (hub) => `https://moida.test/${hub}` });
  const known: Partial<AppCommands> = {
    connect: (p) => sent.push(JSON.stringify(p)),
    walk: (p) => sent.push(JSON.stringify(p)),
    mapOff: (id) => sent.push(`mapOff ${id}`),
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
  const page = await browser.newPage({
    ...{ viewport: { width: 1440, height: 900 }, deviceScaleFactor: process.env.OUT ? 2 : 1 },
  });
  page.setDefaultTimeout(5000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const save = async (name: string) => {
    if (process.env.OUT) await page.screenshot({ path: `${process.env.OUT}/${name}.png` });
  };
  const heard = async (press: object) => {
    const line = JSON.stringify(press);
    for (let i = 0; i < 100 && !sent.includes(line); i++) await page.waitForTimeout(20);
    assert.ok(sent.includes(line), `${line} ← ${sent.join(' ')}`);
  };

  bridge.login('done', 'https://moida.test');
  bridge.status({
    ...{ name: '노트북', connected: true, hubId: id(99), paused: false, running: 0 },
    ...{ refused: null, waits: [], shares: [], asks: [], hands: ['desktop'], grants: [] },
  });
  bridge.tell('works', { items: [], loaded: true, error: null });
  bridge.tell('maps', { items: [{ site: 'gw.example.com', count: 24 }] });
  await page.goto(url);
  await page.getByText('무엇을 할까요?').waitFor();
  await page
    .getByRole('navigation', { name: '메뉴' })
    .getByRole('button', { name: '연결' })
    .click();
  await heard({ do: 'open' });
  return { page, bridge, sent, save, heard, errors };
}

test('서비스와 사이트를 한 화면에서 보고, 찾아서 더하고, 뺀다', {
  skip: !existsSync(path),
}, async (t) => {
  const { page, bridge, sent, save, heard, errors } = await opened(t);
  const find = page.getByRole('textbox', { name: '연결 찾기' });
  assert.equal(await find.count(), 0, '옛 서버');

  bridge.tell('connects', LIST);
  await find.waitFor();
  const services = page.getByRole('region', { name: '서비스' });
  const sites = page.getByRole('region', { name: '사이트' });
  await services.getByText('도구 22개 · 사람이 직접 할 2개는 꺼 둠').waitFor();
  await sites.getByText('화면 24개를 기억 · 바로 읽기 3개(쪽지함 · 결재함 · 게시판)').waitFor();
  await sites.getByText('10분마다 확인').waitFor();
  await sites.getByText('아직 해 본 일이 없어요').waitFor();
  await save('list');
  await services.getByRole('button', { name: '로그인 필요' }).click();
  await heard({ do: 'web', q: '' });
  // 빼기는 두 번 누른다
  await sites.getByRole('button', { name: '인사 시스템 빼기' }).click();
  assert.ok(!sent.some((s) => s.includes('drop')));
  await sites.getByRole('button', { name: '인사 시스템 정말 빼기' }).click();
  await heard({ do: 'drop', id: id(32) });

  await find.fill('jira');
  // 그사이 목록이 새로 와도 쓰던 글과 커서는 그대로다
  bridge.tell('connects', { ...LIST, busy: false });
  await page.waitForTimeout(50);
  assert.equal(await find.inputValue(), 'jira');
  await find.press('Enter');
  await heard({ do: 'find', q: 'jira' });
  const asked = { ...LIST, asked: 'jira' };
  bridge.tell('connects', asked);
  await page.getByText('찾는 중이에요').waitFor();
  const found = {
    title: 'Jira',
    official: way('Jira · Confluence', {}),
    others: [
      way('Jira 도우미', { does: '이슈 찾기', publisher: 'someone', official: false, login: null }),
    ],
    ...{ site: null, syncedAt: new Date().toISOString() },
  };
  bridge.tell('connects', { ...asked, found });
  const best = page.getByRole('region', { name: '가장 좋은 방법' });
  await best.getByText('회사(atlassian.com)가 직접 만든 공식 MCP예요').waitFor();
  const rest = page.getByRole('region', { name: '다른 방법' });
  assert.equal(await rest.getByText('Jira 도우미').count(), 0, '접어 둔다');
  await save('find');
  await rest.getByRole('button', { name: '보기' }).click();
  await rest.getByText('게시자 someone').waitFor();
  await best.getByRole('button', { name: '웹에서 더하기' }).click();
  await heard({ do: 'web', q: 'jira' });
  // 회사마다 주소가 다른 서비스: 비어 있으면 보내지 않고 적게 한다
  const add = rest.getByRole('button', { name: '더하기', exact: true });
  await add.click();
  assert.ok(!sent.some((s) => s.includes('"site"')));
  await page.keyboard.type('acme.example.com');
  await add.click();
  await heard({ do: 'site', url: 'acme.example.com', name: 'Jira' });
  bridge.tell('connects', { ...LIST, error: '이미 더한 사이트예요: acme.example.com' });
  await page.getByRole('alert').waitFor();
  assert.equal(await find.inputValue(), '');

  await page.setViewportSize({ width: 560, height: 820 });
  await page.waitForTimeout(80);
  const wide = await page.evaluate(() => {
    const body = document.querySelector('[data-keep="links"]');
    return body === null || body.scrollWidth > body.clientWidth;
  });
  assert.equal(wide, false);
  await save('small');
  assert.deepEqual(errors, []);
});

const WALKS: WalksView = {
  ...{ now: null, see: null, error: null },
  items: [
    {
      ...{ site: 'hr.example.com', url: 'https://hr.example.com/', ms: 100_000, pages: 31 },
      at: new Date(Date.now() - 86_400_000).toISOString(),
      ...{ why: 'limit', shut: [{ name: '로그아웃', why: 'leave' }] },
    },
  ],
};
const MORE: ConnectsView = {
  ...LIST,
  sites: LIST.sites.slice(1),
  picks: [
    {
      ...{ title: 'Jira · Confluence', site: 'team.atlassian.net', way: 'mcp', times: 6 },
      url: 'https://team.atlassian.net/',
    },
    {
      ...{ title: 'gw.example.com', site: 'gw.example.com', way: 'walk', times: 9 },
      url: 'https://gw.example.com/',
    },
  ],
  kinds: [
    { key: 'plan', title: '일정 · 할 일' },
    { key: 'talk', title: '대화 · 고객' },
  ],
  shelf: [
    { title: 'Linear', domains: [], kind: 'plan', does: '이슈와 프로젝트', added: false },
    { title: 'Asana', domains: [], kind: 'plan', does: '할 일과 프로젝트', added: true },
    { title: 'Slack', domains: [], kind: 'talk', does: '채널과 메시지', added: false },
  ],
};

test('자주 쓰는 곳에서 권하고, 메뉴를 알아보고, 둘러본다', {
  skip: !existsSync(path),
}, async (t) => {
  const { page, bridge, sent, save, heard, errors } = await opened(t);
  const sentOff = () => sent.includes('mapOff hr.example.com');
  bridge.tell('maps', { items: [{ site: 'hr.example.com', count: 31 }] });
  bridge.tell('page', { on: true, state: 'idle', apis: [], flows: [] });
  bridge.tell('walks', WALKS);
  bridge.tell('connects', MORE);
  const often = page.getByRole('region', { name: '자주 쓰는 곳' });
  const sites = page.getByRole('region', { name: '사이트' });
  await often.getByText('최근 2주에 6번 일했어요 · 공식 MCP로 바꾸면').waitFor();
  await sites.getByText('화면 31개를 기억 · 어제 알아봄').waitFor();
  await save('picks');
  await often.getByRole('button', { name: 'Jira · Confluence 웹에서 더하기' }).click();
  await heard({ do: 'web', q: 'Jira · Confluence' });
  await often.getByRole('button', { name: 'Jira · Confluence 괜찮아요' }).click();
  await heard({ do: 'no', site: 'team.atlassian.net' });
  await often.getByRole('button', { name: 'gw.example.com 메뉴 알아보기' }).click();
  await heard({ do: 'start', url: 'https://gw.example.com/' });
  // 더하지 않은 사이트도 알아보는 동안 사이트 줄에 보인다
  bridge.tell('walks', { ...WALKS, now: { site: 'gw.example.com', pages: 7 } });
  await sites.getByText('메뉴 알아보는 중 · 화면 7개를 봤어요').waitFor();
  assert.ok(await sites.getByRole('button', { name: '쇼핑몰 관리자 메뉴 알아보기' }).isDisabled());
  await save('walking');
  await sites.getByRole('button', { name: 'gw.example.com 메뉴 알아보기 멈추기' }).click();
  await heard({ do: 'stop' });
  bridge.tell('walks', {
    ...WALKS,
    error: { site: 'shop.example.com', text: '로그인 화면이 나왔어요' },
  });
  await sites.getByText('로그인 화면이 나왔어요').waitFor();

  const shelf = page.getByRole('region', { name: '둘러보기' });
  await shelf.getByText('더해 둠').waitFor();
  assert.equal(await shelf.getByText('Slack').count(), 0);
  await shelf.getByRole('button', { name: '대화 · 고객' }).click();
  await shelf.getByRole('button', { name: 'Slack 웹에서 더하기' }).click();
  await heard({ do: 'web', q: 'Slack' });

  await sites.getByRole('button', { name: '인사 시스템 알아본 메뉴 보기' }).click();
  await heard({ do: 'see', site: 'hr.example.com' });
  const places = [
    { path: ['근태', '휴가 신청'], fields: ['종류(연차 · 반차)', '날짜', '사유'] },
    { path: ['급여'], fields: ['연도', '월'] },
    { path: ['근태'], fields: [] },
    { path: ['근태', '연장 근무 신청'], fields: ['날짜', '시작', '끝'] },
  ];
  bridge.tell('walks', { ...WALKS, see: { site: 'hr.example.com', places } });
  const menu = page.getByRole('region', { name: '알아본 메뉴' });
  await menu.getByText('종류(연차 · 반차) · 날짜 · 사유').waitFor();
  assert.deepEqual(await menu.locator('.wk-l > span:first-child').allTextContents(), [
    ...['근태', '휴가 신청', '연장 근무 신청', '급여'],
  ]);
  await page.getByText('어제 1분 40초 동안 알아봄').waitFor();
  await page.getByText('나가는 단추').waitFor();
  await save('see');
  await page.getByRole('button', { name: '지우기' }).click();
  await page.getByRole('button', { name: '정말 지우기' }).click();
  for (let i = 0; i < 50 && !sentOff(); i++) await page.waitForTimeout(20);
  assert.ok(sentOff());
  await page.getByRole('button', { name: '연결로 돌아가기' }).click();
  await heard({ do: 'see', site: null });

  // 직접 연결이 꺼져 있으면 한 번에 켜고, 다루지 못하는 컴퓨터에는 단추가 없다
  bridge.tell('walks', WALKS);
  bridge.tell('page', { on: false, state: 'off', apis: [], flows: [] });
  await sites.getByRole('button', { name: /쇼핑몰 관리자 Chrome 직접 연결 켜고/ }).waitFor();
  await page.setViewportSize({ width: 560, height: 900 });
  await page.waitForTimeout(80);
  const wide = await page.evaluate(() => document.body.scrollWidth > window.innerWidth);
  assert.equal(wide, false);
  await save('narrow');
  assert.deepEqual(errors, []);
});
