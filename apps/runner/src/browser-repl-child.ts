/** 자식 프로세스가 쓰는 답 한 줄의 표시 (stdout의 다른 글과 섞이지 않게) */
export const REPL_MARK = '@@moida-run@@';

/**
 * browser_run의 자식 프로세스 코드 (2026-11-30 브라우저 설계 1번 B단계, CommonJS, -e로 넘긴다: 러너의 TS 등록 없이 돈다).
 * 표준 입력의 첫 줄로 설정({ gate, playwright, steps })을 받고, 그 뒤 한 줄마다 { id, code }를 받아 돌린다.
 * 일 하나 동안 살아 있다: 관문(CdpGate, 이 일의 탭만 · 바깥 가로채기)에 한 번 붙고 그 연결을 계속 쓴다.
 * 코드는 vm의 빈 맥락(호출 사이에 같은 맥락)에서 async 본문으로 돈다. 받는 것은 도우미뿐이다:
 *   page · state(호출 사이에 남는 칸) · open · use · tabs · nextTab · read · aria · shot · stop · upload · help · wait · console
 * 답: { id, ok, value?, logs?, error?, url, title, tabs, stop? }. 마지막 버튼은 누르지 않고 stop()으로 멈춘다
 * (멈춘 자리는 부모(러너 쪽)가 확인해 browser-stop.json으로 쓴다). 파일 칸은 넣지 않고 upload()로 멈춘다 (승인 뒤 러너가 넣는다)
 */
export const REPL_SOURCE = `
const vm = require('node:vm');
const path = require('node:path');
const readline = require('node:readline');
const VALUE_MAX = 8192;
const LOG_MAX = 4096;
const TEXT_MAX = 8000;
const send = (m) => process.stdout.write('\\n${REPL_MARK}' + JSON.stringify(m) + '\\n');
const box = vm.createContext(Object.create(null));
const state = vm.runInContext('Object.create(null)', box);
let cfg = null;
let browser = null;
let context = null;
let page = null;
let shots = 0;
let stopped = null;

const clip = (text, max) => (text.length > max ? text.slice(0, max) + ' …(잘림)' : text);
const connect = async () => {
  if (browser && browser.isConnected()) return;
  const { chromium } = require(cfg.playwright);
  browser = await chromium.connectOverCDP(cfg.gate, { timeout: 15000 });
  context = browser.contexts()[0] || (await browser.newContext());
  page = context.pages()[0] || (await context.newPage());
};
const blockedError = (e) => /ERR_BLOCKED_BY_CLIENT/.test(String((e && e.message) || e));
const helpers = (logs) => Object.freeze({
  get page() { return page; },
  state,
  open: async (url) => {
    const next = await context.newPage();
    try {
      await next.goto(String(url), { timeout: 30000 });
    } catch (e) {
      if (blockedError(e)) { await next.close().catch(() => {}); throw new Error('허용 출처 밖이에요: ' + String(url)); }
      throw e;
    }
    page = next;
    return next;
  },
  use: (i) => {
    const found = context.pages()[Number(i)];
    if (!found) throw new Error('그 번호의 탭이 없어요: ' + i);
    page = found;
    return found;
  },
  tabs: async () => Promise.all(context.pages().map(async (p, i) => ({ i, url: p.url(), title: await p.title().catch(() => ''), current: p === page }))),
  nextTab: async (action) => {
    const waiting = context.waitForEvent('page', { timeout: 15000 });
    await action();
    const next = await waiting;
    await next.waitForLoadState('domcontentloaded').catch(() => {});
    page = next;
    return next;
  },
  read: async (selector) => clip(String(await (selector ? page.locator(String(selector)).first() : page.locator('body')).innerText({ timeout: 10000 })).trim(), TEXT_MAX),
  aria: async (selector) => clip(String(await (selector ? page.locator(String(selector)).first() : page.locator('body')).ariaSnapshot({ timeout: 10000 })), TEXT_MAX),
  shot: async (name) => {
    shots += 1;
    const safe = String(name || 'step').replace(/[^A-Za-z0-9가-힣_-]/g, '').slice(0, 40) || 'step';
    const file = path.join(cfg.steps, 'run-' + String(shots).padStart(3, '0') + '-' + safe + '.jpeg');
    await page.screenshot({ type: 'jpeg', quality: 70, path: file, timeout: 15000 });
    return path.basename(file);
  },
  stop: (at) => {
    if (!at || typeof at !== 'object') throw new Error('stop({ button, note })처럼 객체로 적어요');
    stopped = Object.assign({ stop: 'final_click', page_url: page.url() }, JSON.parse(JSON.stringify(at)));
    return '멈췄어요 (이 일에서는 더 돌리지 않아요)';
  },
  upload: (at) => {
    if (!at || typeof at !== 'object') throw new Error('upload({ field, files, note })처럼 객체로 적어요');
    stopped = Object.assign({ stop: 'upload', page_url: page.url() }, JSON.parse(JSON.stringify(at)));
    return '파일 칸 앞에서 멈췄어요 (승인 뒤 러너가 넣고 이 일이 이어서 와요)';
  },
  help: (at) => {
    if (!at || typeof at !== 'object') throw new Error('help({ reason, ask })처럼 객체로 적어요');
    stopped = Object.assign({ stop: 'help', page_url: page.url() }, JSON.parse(JSON.stringify(at)));
    return '같이 하기로 멈췄어요 (관리자가 화면에서 돕고 "이어서 하기"를 누르면 이 탭에서 이어서 와요)';
  },
  wait: (ms) => new Promise((done) => setTimeout(done, Math.max(0, Math.min(Number(ms) || 0, 10000)))),
  console: Object.freeze({ log: (...a) => { logs.push(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')); } }),
});

const run = async (id, code) => {
  const logs = [];
  const reply = { id, ok: false };
  try {
    await connect();
    const fn = vm.runInContext('(async ({ page, state, open, use, tabs, nextTab, read, aria, shot, stop, upload, help, wait, console }) => {\\n' + code + '\\n})', box, { timeout: 1000 });
    const value = await fn(helpers(logs));
    reply.ok = true;
    if (value !== undefined) {
      let text;
      try { text = JSON.stringify(value); } catch { text = JSON.stringify(String(value)); }
      if (text !== undefined) reply.value = text.length > VALUE_MAX ? clip(text, VALUE_MAX) : JSON.parse(text);
    }
  } catch (e) {
    const message = String((e && e.message) || e).split('\\n')[0].slice(0, 500);
    const stack = String((e && e.stack) || '').split('\\n').slice(1, 4).map((l) => l.trim()).join(' | ').slice(0, 500);
    reply.error = stack ? message + ' (' + stack + ')' : message;
  }
  if (logs.length > 0) reply.logs = clip(logs.join('\\n'), LOG_MAX);
  try {
    reply.url = page ? page.url() : '';
    reply.title = page ? await page.title().catch(() => '') : '';
    reply.tabs = context ? await helpers(logs).tabs() : [];
  } catch { reply.tabs = []; }
  if (stopped) reply.stop = stopped;
  send(reply);
};

readline.createInterface({ input: process.stdin }).on('line', (line) => {
  let message;
  try { message = JSON.parse(line); } catch { return; }
  if (cfg === null) { cfg = message; return; }
  void run(message.id, String(message.code || ''));
});
process.stdin.on('end', async () => {
  try { if (browser) await browser.close(); } catch {}
  process.exit(0);
});
`;
