import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HandError, type VerbContext } from '../hands';
import { DeskBrowser } from './desk-browser';
import type { DeskClient } from './desk-client';

// 로그인한 Moida 서버의 화면은 누르지 않는다 (docs/허브.md 5z-4장): 사이트 범위와 상관없이, 주소를 읽지 못한 창도

type Page = { url?: string; inner?: boolean };

const SERVER = 'https://moida.example.com';

function setup(pages: Record<string, Page>, server: string | null = SERVER) {
  const desk: DeskClient = {
    call: async (op, args = {}) => {
      if (op === 'url') return pages[String(args.window)] ?? {};
      if (op === 'windows')
        return {
          windows: Object.keys(pages).map((window) => ({
            window,
            app: 'chrome',
            title: '',
            here: !window.startsWith('away'),
            minimized: window.startsWith('down'),
          })),
        };
      return {};
    },
    close: () => {},
  };
  const browser = new DeskBrowser(desk, () => server);
  const ctx = (sites: string[] = []) =>
    ({
      signal: new AbortController().signal,
      site: (url) => sites.length === 0 || (!!url && sites.includes(new URL(url).hostname)),
    }) as VerbContext;
  const guard = (window: string, app = 'chrome', sites: string[] = []) =>
    browser.guard({ window, app, title: '' }, ctx(sites)).then(
      () => 'ok',
      (e) => (e instanceof HandError ? e.code : String(e)),
    );
  return { browser, ctx, guard };
}

test('Moida의 화면은 범위에 있어도 누르지 않는다. 다른 사이트 · 새 탭 · 브라우저가 아닌 앱은 그대로', async () => {
  const { guard } = setup({
    own: { url: 'https://moida.example.com/admin/hubs' },
    plain: { url: 'http://MOIDA.example.com./x' },
    port: { url: 'https://moida.example.com:8443/' },
    other: { url: 'https://mail.example.com/' },
    blank: { inner: true },
  });
  assert.equal(await guard('own'), 'own_console');
  assert.equal(await guard('own', 'chrome', ['moida.example.com']), 'own_console');
  assert.equal(await guard('plain'), 'own_console');
  assert.equal(await guard('port'), 'ok');
  assert.equal(await guard('other'), 'ok');
  assert.equal(await guard('blank'), 'ok');
  assert.equal(await guard('blank', 'chrome', ['mail.example.com']), 'out_of_scope');
  assert.equal(await guard('own', 'kakaotalk'), 'ok');
});

test('주소를 읽지 못한 창: 보이는 같은 브라우저 창들로 본다. 하나도 못 읽으면 누르지 않는다', async () => {
  assert.equal(await setup({ menu: {} }).guard('menu'), 'out_of_scope');
  assert.equal(await setup({ menu: {} }).guard(''), 'out_of_scope');
  const other = { url: 'https://mail.example.com/' };
  const own = { url: `${SERVER}/admin` };
  assert.equal(await setup({ menu: {}, other }).guard('menu'), 'ok');
  assert.equal(await setup({ menu: {}, other, own }).guard('menu'), 'own_console');
  // 내려 둔 창 · 다른 데스크톱의 창에서 뜬 메뉴일 수는 없다
  assert.equal(await setup({ menu: {}, other, down: own, away: own }).guard('menu'), 'ok');
  assert.equal(await setup({ menu: {}, down: other }).guard('menu'), 'out_of_scope');
});

test('Moida의 주소는 열지 않는다. 로그인 전이면 막을 서버가 없다', () => {
  const { browser, ctx } = setup({});
  const open = (b: DeskBrowser, url: string) => {
    try {
      return b.openUrl('chrome', url, ctx());
    } catch (e) {
      return e instanceof HandError ? e.code : String(e);
    }
  };
  assert.equal(open(browser, `${SERVER}/admin/hubs`), 'own_console');
  assert.equal(open(browser, 'https://example.com/'), 'https://example.com/');
  assert.equal(open(setup({}, null).browser, `${SERVER}/`), `${SERVER}/`);
});
