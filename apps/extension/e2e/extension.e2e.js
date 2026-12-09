// 확장을 실제 Chromium(창 없이)에 올려 처음부터 끝까지 본다.
//   - 가짜 Moida(127.0.0.1)과 가짜 글 페이지(context.route)
//   - 연결은 승인 창을 띄울 수 없어 서비스 워커로 저장소에 열쇠를 넣는다 (연결 흐름은 단위 테스트가 본다)
//   - 연결할 때 받는 사이트 권한과, 팝업을 누를 때 받는 activeTab 대신 시험용 manifest에 host_permissions를 더한다
// Playwright(require('playwright'))와 그 Chromium이 없으면 건너뛴다.
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ACCESS_TOKEN, FakeMoida } from './fake-moida.js';
import { ARTICLE } from './fake-pages.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ARTICLE_URL = 'https://news.example/articles/1';

function loadPlaywright() {
  try {
    const playwright = createRequire(import.meta.url)('playwright');
    return existsSync(playwright.chromium.executablePath()) ? playwright : null;
  } catch {
    return null;
  }
}
const playwright = loadPlaywright();

/** check가 참이 될 때까지 (기본 15초) */
async function until(check, what, ms = 15_000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`기다렸지만 오지 않았어요: ${what}`);
    await new Promise((done) => setTimeout(done, 100));
  }
}

/** 시험용 확장 폴더: 저장소의 확장 + host_permissions */
function extensionCopy(dir) {
  cpSync(join(root, 'src'), join(dir, 'src'), { recursive: true });
  const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
  manifest.host_permissions = ['http://127.0.0.1/*', 'https://news.example/*'];
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest));
}

describe('확장 (Chromium)', { skip: playwright ? false : 'Playwright · Chromium 없음' }, () => {
  const moida = new FakeMoida();
  const temp = mkdtempSync(join(tmpdir(), 'moida-extension-'));
  let context;
  let worker;

  before(async () => {
    await moida.start();
    extensionCopy(join(temp, 'extension'));
    const extension = join(temp, 'extension');
    context = await playwright.chromium.launchPersistentContext(join(temp, 'profile'), {
      channel: 'chromium',
      args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    });
    worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    await context.route('https://news.example/**', (route) =>
      route.fulfill({ contentType: 'text/html; charset=utf-8', body: ARTICLE }),
    );
    // 연결한 것처럼: 열쇠를 넣는다
    await worker.evaluate(
      ({ site, token }) =>
        chrome.storage.local.set({
          connection: {
            site,
            mcp: `${site}/mcp`,
            tokenEndpoint: `${site}/oauth/token`,
            revokeEndpoint: `${site}/oauth/revoke`,
            clientId: 'e2e-client',
            accessToken: token,
            refreshToken: 'e2e-refresh',
            expiresAt: new Date(Date.now() + 3600_000).toISOString(),
            scope: 'upload delegate inbox',
          },
        }),
      { site: moida.site, token: ACCESS_TOKEN },
    );
  });

  after(async () => {
    await context?.close();
    await moida.stop();
    rmSync(temp, { recursive: true, force: true });
  });

  it('팝업: 배지 · 이 페이지 보관 · 맡기기 · 콘솔 열기', async () => {
    const article = await context.newPage();
    await article.goto(ARTICLE_URL);
    await article.evaluate(() => {
      const range = document.createRange();
      range.selectNodeContents(document.getElementById('quote'));
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    });
    await article.bringToFront();
    // 지난번 연결이 실패한 까닭은 다음에 팝업을 열 때 한 번 보인다
    await worker.evaluate(() =>
      chrome.storage.local.set({ connectProblem: '연결하지 못했어요: 시험' }),
    );
    // 팝업은 보던 창에 붙어 열린다. 시험에서는 따로 작은 창으로 연다
    const opened = context.waitForEvent('page');
    await worker.evaluate(
      (url) => chrome.windows.create({ url, type: 'popup' }),
      worker.url().replace('src/background.js', 'src/popup/popup.html'),
    );
    const popup = await opened;
    await popup.waitForSelector('#connected:not([hidden])');
    assert.equal(await popup.textContent('#state'), `연결: ${new URL(moida.site).host}`);
    assert.equal(await popup.textContent('#result.error'), '연결하지 못했어요: 시험');
    const { connectProblem } = await worker.evaluate(() =>
      chrome.storage.local.get('connectProblem'),
    );
    assert.equal(connectProblem, undefined);
    await until(async () => (await popup.textContent('#count')) === '결재 2', '결재 수');
    assert.equal(await worker.evaluate(() => chrome.action.getBadgeText({})), '2');
    const alarm = await worker.evaluate(() => chrome.alarms.get('inbox'));
    assert.equal(alarm?.periodInMinutes, 1);

    await popup.click('#keep');
    await until(async () => (await popup.textContent('#result')) === '보관했어요', '보관');
    const [kept] = moida.argumentsOf('keep_page');
    assert.equal(kept.url, ARTICLE_URL);
    assert.equal(kept.title, '읽을 만한 글');
    assert.equal(kept.text, '이 문단을 골라 보관해요.');

    const chat = context.waitForEvent('page', (p) => p.url().includes('/admin/chats/'));
    await popup.fill('#words', '이 글을 세 줄로 요약해 줘');
    await popup.click('#ask button[type=submit]');
    assert.equal((await chat).url(), `${moida.site}/admin/chats/chat-1`);
    const [asked] = moida.argumentsOf('ask_agent');
    assert.equal(
      asked.message,
      `이 글을 세 줄로 요약해 줘\n\n페이지: ${ARTICLE_URL}\n제목: 읽을 만한 글\n\n고른 부분:\n이 문단을 골라 보관해요.`,
    );
    assert.match(asked.request_id, /^[0-9a-f-]{36}$/);

    const admin = context.waitForEvent('page', (p) => p.url() === `${moida.site}/admin`);
    await popup.click('#console');
    await admin;
  });
});
