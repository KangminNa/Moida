import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { AppBridge } from './app-bridge';
import type { AppCommands } from './app-commands';
import { AppPreview } from './app-preview';
import type { GetView, GithubView } from './github/add-project';
import type { GithubPress } from './github/github-press';

// 프로젝트 추가 창 (docs/허브.md 5d-7장): 로그인 코드 · 고르기 · 받기 · 끝나면 그 폴더의 새 작업

const path = process.env.MOIDA_HUB_BROWSER ?? '/opt/pw-browsers/chromium';
const HUB = '0193e000-0000-7000-8000-0000000000e2';
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
const row = (name: string, about: string, hours: number, closed = true, here = '') => ({
  ...{ name, about, closed, at: ago(hours), here: here || null },
});
const REPOS = [
  row('my-team/shop-web', '쇼핑몰 화면', 2),
  row('my-team/shop-api', '결제와 주문 API', 5, true, '/src/shop-api'),
  row('my-team/admin', '관리자 페이지', 75),
  row('me/notes', '메모 앱', 200, false),
  row('me/dotfiles', '터미널 설정', 900, false),
];
const VIEW: GithubView = {
  ...{ account: { state: 'out', code: null, error: null }, repos: [], loading: false },
  ...{ more: false, error: null, home: '~/code', get: null },
};
const GET: GetView = {
  ...{ name: 'my-team/shop-web', to: '~/code/shop-web', own: false, step: 'check', percent: 0 },
  ...{ error: null, free: null, folder: null, projectId: null, note: null },
};

test('프로젝트 추가: 로그인하고 골라 받으면 그 폴더에서 새 작업이 열린다', {
  skip: !existsSync(path),
}, async (t) => {
  const sends: GithubPress[] = [];
  const bridge = new AppBridge({ web: (hub) => `https://moida.test/${hub}` });
  const commands = new Proxy({} as AppCommands, {
    get: (_, name) => (name === 'github' ? (p: GithubPress) => sends.push(p) : () => {}),
  });
  const app = new AppPreview(bridge, commands);
  const url = await app.listen();
  const browser = await chromium.launch({ executablePath: path });
  t.after(async () => {
    await browser.close();
    app.close();
  });
  const grant = (folder: string) =>
    (['files', 'shell'] as const).map((hand) => ({
      ...{ id: `${hand}:${folder}`, hand, target: folder, mode: 'write' as const },
      localOff: false,
    }));
  const status = (folders: string[]) =>
    bridge.status({
      ...{ name: '노트북', connected: true, hubId: HUB, paused: false, running: 0 },
      ...{ refused: null, waits: [], shares: [], asks: [], hands: ['files', 'shell'] },
      grants: folders.flatMap(grant),
    });
  const show = (over: Partial<GithubView>) => bridge.tell('github', { ...VIEW, ...over });
  const signed: Partial<GithubView> = {
    ...{ account: { state: 'in', code: null, error: null }, repos: REPOS },
  };
  status(['/src/shop-api']);
  const page = await browser.newPage({
    viewport: { width: 1200, height: 760 },
    deviceScaleFactor: process.env.OUT ? 2 : 1,
  });
  page.setDefaultTimeout(5000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const shot = async (name: string) => {
    if (process.env.OUT) await page.screenshot({ path: `${process.env.OUT}/add-${name}.png` });
  };
  const sent = async (want: GithubPress) => {
    for (let i = 0; i < 60 && sends.length === 0; i++) await page.waitForTimeout(20);
    assert.deepEqual(sends.shift(), want);
  };
  await page.goto(url);
  const plus = page.getByRole('button', { name: '프로젝트 추가' });
  await plus.click();
  await sent({ do: 'look' });
  const box = page.getByRole('dialog', { name: '프로젝트 추가' });
  show({});
  await shot('0-out');
  await box.getByRole('button', { name: 'GitHub 로그인' }).click();
  await sent({ do: 'login' });
  show({ account: { state: 'waiting', code: '7F3K-92QD', error: null } });
  await box.getByText('7F3K-92QD').waitFor();
  await box.getByRole('button', { name: '브라우저 열기' }).waitFor();
  await shot('1-login');

  // 고르기: 찾는 글은 목록이 다시 와도 남는다
  show(signed);
  const go = box.getByRole('button', { name: '가져오기', exact: true });
  assert.ok(await go.isDisabled());
  const find = box.getByLabel('저장소 찾기');
  await find.fill('shop');
  show(signed);
  await page.waitForTimeout(50);
  assert.equal(await find.inputValue(), 'shop');
  assert.ok(await find.evaluate((el) => el === document.activeElement));
  assert.equal(await box.locator('.add-row').count(), 2);
  await box.getByRole('button', { name: 'my-team/shop-api 열기' }).click();
  await sent({ do: 'open', folder: '/src/shop-api' });
  await find.fill('');
  await box.getByRole('button', { name: /^my-team\/shop-web/ }).click();
  await box.getByText('~/code/shop-web').waitFor();
  await shot('2-list');
  await box.getByRole('button', { name: '바꾸기' }).click();
  await sent({ do: 'home' });
  await go.click();
  await sent({ do: 'get', repo: 'my-team/shop-web', as: null });

  // 이름이 겹치면 다른 이름으로
  const error = '같은 이름의 폴더가 이미 있어요';
  show({ ...signed, get: { ...GET, step: 'failed', error, free: 'shop-web-2' } });
  await box.getByRole('alert').waitFor();
  await shot('4-taken');
  await box.getByRole('button', { name: 'shop-web-2로 받기' }).click();
  await sent({ do: 'get', repo: 'my-team/shop-web', as: 'shop-web-2' });
  show({ ...signed, get: { ...GET, step: 'receive', percent: 64 } });
  await box.getByText('코드 받는 중 64%').waitFor();
  await shot('3-get');
  const cancel = box.getByRole('button', { name: '취소' });
  await cancel.focus();
  show({ ...signed, get: { ...GET, step: 'receive', percent: 65 } });
  await box.getByText('65%').waitFor();
  // 다시 그려도 누르려던 단추에 머문다
  assert.ok(await cancel.evaluate((el) => el === document.activeElement));
  await cancel.click();
  await sent({ do: 'cancel' });

  // 알릴 것이 없으면 창이 닫히고 받은 폴더에서 새 작업
  status(['/src/shop-api', '/home/me/code/shop-web']);
  show({
    ...signed,
    get: { ...GET, step: 'done', percent: 100, folder: '/home/me/code/shop-web' },
  });
  await box.waitFor({ state: 'detached' });
  await sent({ do: 'clear' });
  assert.equal(await page.getByLabel('작업할 폴더').inputValue(), '/home/me/code/shop-web');
  await shot('5-done');

  // 주소로 · 폴더로, Esc로 닫기
  show(signed);
  await plus.click();
  await sent({ do: 'look' });
  await box.getByRole('button', { name: '주소로 가져오기' }).click();
  await box.getByLabel('저장소 주소').fill('https://gitlab.com/team/api');
  await shot('6-address');
  await box.getByLabel('저장소 주소').press('Enter');
  await sent({ do: 'url', url: 'https://gitlab.com/team/api', as: null });
  await box.getByRole('button', { name: '내 컴퓨터 폴더' }).click();
  await box.getByRole('button', { name: '폴더 고르기' }).click();
  await sent({ do: 'folder' });
  // 등록하지 못했으면 까닭을 읽고 시작한다
  const note = '이 컴퓨터에서는 바로 쓸 수 있어요. 웹의 프로젝트에는 관리자가 더할 수 있어요';
  show({ ...signed, get: { ...GET, step: 'done', folder: '/src/shop-api', note } });
  await box.getByText(note).waitFor();
  await shot('7-note');
  await box.getByRole('button', { name: '작업 시작' }).click();
  await sent({ do: 'clear' });
  assert.equal(await page.getByLabel('작업할 폴더').inputValue(), '/src/shop-api');
  show(signed);
  await plus.click();
  await sent({ do: 'look' });
  await page.keyboard.press('Escape');
  await box.waitFor({ state: 'detached' });

  // 웹에서 고른 저장소: 창을 열지 않아도 물음이 뜨고, 허용하면 권한 화면에서 끌 수 있다
  const ask = { kind: 'get' as const, name: 'my-team/shop-web', to: '~/code/shop-web' };
  bridge.tell('webAdd', { on: false, ask });
  show({ ...signed, get: { ...GET, step: 'ask' } });
  await page.getByText('웹에서 고른 저장소를 이 컴퓨터로 받을까요?').waitFor();
  await shot('10-ask');
  await page.waitForTimeout(700);
  await page.getByRole('button', { name: '허용', exact: true }).click();
  await sent({ do: 'answer', ok: true });
  bridge.tell('webAdd', { on: true, ask: null });
  show(signed);
  await page.getByRole('button', { name: '설정', exact: true }).click();
  const off = page.getByRole('switch', { name: '웹에서 고른 저장소 받기 끄기' });
  await off.scrollIntoViewIfNeeded();
  await shot('11-allowed');
  await off.click();
  await sent({ do: 'askAgain' });
  bridge.tell('webAdd', { on: false, ask: null });
  await off.waitFor({ state: 'detached' });
  await page.keyboard.press('Escape');

  if (process.env.OUT) {
    await page.setViewportSize({ width: 420, height: 640 });
    await page.evaluate('addOpen()');
    await shot('8-narrow');
    await page.setViewportSize({ width: 1200, height: 760 });
    await page.evaluate(`document.documentElement.dataset.theme = 'light'`);
    await shot('9-light');
  }
  assert.deepEqual(errors, []);
});
