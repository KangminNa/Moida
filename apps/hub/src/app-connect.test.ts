import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { AppBridge } from './app-bridge';
import type { AppCommands } from './app-commands';
import { AppPreview } from './app-preview';
import type { ConnectsView, ConnectWay } from './connect/hub-connects';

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

test('서비스와 사이트를 한 화면에서 보고, 찾아서 더하고, 뺀다', {
  skip: !existsSync(path),
}, async (t) => {
  const sent: string[] = [];
  const bridge = new AppBridge({ web: (hub) => `https://moida.test/${hub}` });
  const known: Partial<AppCommands> = { connect: (p) => sent.push(JSON.stringify(p)) };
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
