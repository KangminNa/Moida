import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { AppBridge } from './app-bridge';
import type { AppCommands } from './app-commands';
import { AppPreview } from './app-preview';
import type { JobPress } from './ask/job-press';
import type { VerbContext } from './hands';
import { LiveDesk } from './live/live-desk';
import { SecretMask } from './secret-mask';
import { ShellProcs } from './shell/shell-procs';

// 앱의 "브라우저" 탭 (docs/허브.md 5d-10장): 진짜 개발 서버의 화면을 앱 안에서 눌러 문제를 찾고, 오류가 난 줄을 보고, 고친 뒤 다시 확인한다

const path = process.env.MOIDA_HUB_BROWSER ?? '/opt/pw-browsers/chromium';
const CHAT = '0193e000-0000-7000-8000-0000000000e2';
const FILE = 'src/coupon-box.js';

const SERVER = `
const { readFileSync } = require('node:fs');
const css = 'body{margin:0;font:16px/1.5 sans-serif;color:#1b1f27;background:#fff}main{max-width:760px;margin:0 auto;padding:36px 28px}' +
  '.r{display:flex;justify-content:space-between;border-top:1px solid #e8eaee;padding:16px 0}.c{display:flex;gap:10px;margin:18px 0}' +
  'input{flex:1;font:inherit;border:1px solid #cfd4dc;border-radius:8px;padding:12px 14px}button{font:inherit;font-weight:600;border:0;border-radius:8px;padding:12px 20px;background:#1f5eff;color:#fff}' +
  '.s{border-top:2px solid #1b1f27;font-weight:700;font-size:20px}';
const page = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>장바구니</title><style>' + css + '</style>' +
  '<main><h1>장바구니</h1><div class="r"><span>드립백 커피 10개</span><b>18,000원</b></div><div class="r"><span>머그컵</span><b>22,000원</b></div>' +
  '<div class="c"><input id="code" aria-label="쿠폰 코드" placeholder="쿠폰 코드"><button id="apply">쿠폰 적용</button></div>' +
  '<div class="r s"><span>합계</span><span id="total">40,000원</span></div><p id="note"></p></main><script type="module" src="/src/coupon-box.js"></' + 'script>';
const s = require('node:http').createServer((q, r) => {
  if (q.url === '/api/points') { r.statusCode = 404; return r.end('no'); }
  if (q.url.startsWith('/api/coupon')) { r.setHeader('content-type', 'application/json'); return r.end('{"discount_rate":10}'); }
  if (q.url.startsWith('/src/')) { r.setHeader('content-type', 'text/javascript; charset=utf-8'); return r.end(readFileSync(__dirname + q.url)); }
  if (q.url !== '/' && q.url !== '/cart') { r.statusCode = 404; return r.end('no'); }
  r.setHeader('content-type', 'text/html; charset=utf-8');
  r.end(page);
});
s.listen(0, '127.0.0.1', () => console.log('Local: http://localhost:' + s.address().port));
`;
const code = (line: string) => `const at = (id) => document.querySelector(id);
const won = (n) => n.toLocaleString('ko-KR') + '원';
const total = 40000;

// 쿠폰을 찾아 합계에서 뺀다
async function apply() {
  const reply = await fetch('/api/coupon?code=' + at('#code').value);
  const found = await reply.json();
  ${line}
  at('#total').textContent = won(total - (total * off) / 100);
  at('#note').textContent = at('#code').value + ' ' + off + '% 할인';
}

at('#apply').addEventListener('click', apply);
fetch('/api/points');
`;
const BROKEN = '  const off = found.discount.toFixed(0);'.trim();
const FIXED = '  const off = found.discount_rate.toFixed(0);'.trim();

test('앱에서 눌러 찾고 → 줄을 보고 → 고친 뒤 확인한다', {
  skip: !existsSync(path),
  timeout: 100_000,
}, async (t) => {
  process.env.MOIDA_HUB_BROWSER ??= path;
  const root = mkdtempSync(join(tmpdir(), 'hub-live-app-'));
  mkdirSync(join(root, '.git'));
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'dev.cjs'), SERVER);
  writeFileSync(join(root, FILE), code(BROKEN));
  const procs = new ShellProcs(new SecretMask({}));
  const bridge = new AppBridge({ web: () => 'https://moida.test/' });
  const live = new LiveDesk(procs, new SecretMask({}), () => null, {
    tell: (view) => bridge.tell('jobLive', view),
    frame: (frame) => bridge.frame(frame),
  });
  const sends: Extract<JobPress, { do: 'send' }>[] = [];
  let drawn = 0;
  const job = (p: JobPress) => {
    if (p.do === 'send') sends.push(p);
    if (p.do === 'live') {
      if (p.act === 'drawn') drawn += 1;
      void live.press(p, p.act === 'look' ? root : null);
    }
    if (p.do !== 'code') return;
    const text = readFileSync(join(root, FILE), 'utf8');
    const rows = text.split('\n').map((line, i) => ({ kind: 'same', at: i + 1, text: line }));
    const [cut, add] = [`  ${BROKEN}`, `  ${FIXED}`];
    rows.splice(8, 1, { kind: 'cut', at: 9, text: cut }, { kind: 'add', at: 9, text: add });
    const value = {
      read: { text, sha: 'x', why: null },
      lines: { lines: rows.slice(5, 14), more: false, why: null },
      changes: {
        branch: 'moida/coupon',
        files: text.includes(BROKEN)
          ? []
          : [{ path: FILE, kind: 'modified', plus: 1, minus: 1, secret: false }],
        more: false,
        commits: [],
      },
    }[p.look.what as 'read'];
    const about = { chatId: CHAT, copy: null, ...p.look, refused: null, message: null };
    bridge.tell('jobCode', { ...about, value } as never);
  };
  const commands = new Proxy({} as AppCommands, {
    get: (_, name) => (name === 'job' ? job : () => {}),
  });
  const app = new AppPreview(bridge, commands);
  const url = await app.listen();
  const browser = await chromium.launch({ executablePath: path });
  t.after(async () => {
    procs.stopAll();
    live.close();
    await browser.close();
    app.close();
  });
  bridge.status({
    ...{ name: '노트북', connected: true, hubId: CHAT, paused: false, running: 0 },
    ...{ refused: null, waits: [], shares: [], asks: [], hands: ['files', 'shell'], grants: [] },
  });
  const say = (state: 'working' | 'done', final?: string) => {
    const at = new Date().toISOString();
    bridge.tell('works', {
      items: [
        {
          ...{ chatId: CHAT, title: '쿠폰 적용 오류', from: 'app', state, ask: null, at },
          ...{ progress: null, doing: '', kind: 'code', queued: false, rivals: false },
          place: { dir: '/src/shop', copy: root, branch: 'moida/coupon' },
        } as never,
      ],
      loaded: true,
      error: null,
    });
    bridge.tell('job', {
      ...{ chatId: CHAT, state, error: null, message: null, spent: null, live: null },
      lines: [
        { kind: 'me', text: '쿠폰 적용하면 합계가 안 바뀌어. 찾아서 고쳐줘', at },
        ...(final ? [{ kind: 'final' as const, text: final, at }] : []),
      ],
    });
  };
  say('done');

  const page = await browser.newPage({
    viewport: { width: 1560, height: 900 },
    deviceScaleFactor: process.env.OUT ? 2 : 1,
  });
  page.setDefaultTimeout(8000);
  const shot = async (name: string) => {
    if (process.env.OUT) await page.screenshot({ path: `${process.env.OUT}/${name}.png` });
  };
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(url);
  await page
    .getByRole('button', { name: /^쿠폰 적용 오류/ })
    .first()
    .click();
  say('done');

  // 개발 서버가 없으면 켜 달라고 한다
  await page.getByRole('button', { name: '화면과 코드', exact: true }).click();
  await page.getByRole('button', { name: 'Moda에게 켜 달라고 하기' }).click();
  assert.equal(sends.at(-1)?.text, '개발 서버를 켜고 화면을 열어 줘');
  await shot('empty');

  const proc = procs.start([process.execPath, 'dev.cjs'], root, '개발 서버', 'node dev.cjs', {
    ...process.env,
  });
  live.changed();
  const screen = page.getByAltText('개발 서버의 화면');
  await screen.waitFor();
  const points = page.getByRole('button', { name: /응답 404 · \/api\/points/ });
  await points.waitFor();
  assert.match(await points.innerText(), /src\/coupon-box\.js:15/);
  assert.match(await points.innerText(), /페이지를 열면 나요/);

  await page.getByLabel('주소', { exact: true }).fill('/cart');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() =>
    (document.querySelector('.live-u') as HTMLInputElement).value.endsWith('/cart'),
  );
  await page.getByText('여는 중…').waitFor({ state: 'detached' });

  // 화면 안의 칸에 쓰고 단추를 누른다. 자리는 페이지의 1280 × 800에서
  const press = async (x: number, y: number) => {
    const box = await screen.boundingBox();
    assert.ok(box);
    await page.mouse.click(box.x + (x * box.width) / 1280, box.y + (y * box.height) / 800);
  };
  await press(500, 275);
  await page.keyboard.type('SUMMER');
  // 모아 쓰는 글자: 다 쓰기 전의 글자도 보이고, 끝나면 한 번만 들어간다
  const cdp = await page.context().newCDPSession(page);
  for (const text of ['ㅇ', '여', '열'])
    await cdp.send('Input.imeSetComposition', { text, selectionStart: 1, selectionEnd: 1 });
  await cdp.send('Input.insertText', { text: '열' });
  await press(930, 275);
  const card = page.getByRole('button', { name: /toFixed 읽기 실패/ });
  await card.waitFor();
  assert.match(await card.innerText(), /src\/coupon-box\.js:9/);
  assert.match(await card.innerText(), /"쿠폰 적용" 누르면 나요/);
  await card.click();
  const below = page.getByRole('region', { name: '코드', exact: true }).last();
  await below.locator('.live-bad', { hasText: 'found.discount.toFixed' }).waitFor();
  await page.waitForTimeout(500);
  await shot('found');

  // 고쳐 달라고 하면 번호와 자리만 보낸다. 페이지의 글은 사람의 말에 섞지 않는다
  await page.getByRole('button', { name: '맡기기', exact: true }).click();
  assert.match(
    sends.at(-1)?.text ?? '',
    /^브라우저에서 찾은 문제 \d+번을 고치고.*\nsrc\/coupon-box\.js:9$/,
  );
  say('working');
  const ctx = (scriptId: string): VerbContext => ({
    ...{ scriptId, signal: AbortSignal.timeout(30_000) },
    ...{ site: () => true, allows: () => true, ask: async () => true },
  });
  const id = Number(/(\d+)번/.exec(sends.at(-1)?.text ?? '')?.[1]);
  const why = '서버는 discount가 아니라 discount_rate로 보내요';
  await live.review({ proc_id: proc.id, id, why }, ctx('w'));
  await page.getByText('고치는 중').waitFor();
  await below.getByText(why).waitFor();
  await shot('fixing');

  writeFileSync(join(root, FILE), code(FIXED));
  await live.review({ proc_id: proc.id, id, again: true }, ctx('a'));
  assert.match(live.taken('a')?.text ?? '', /"state":"fixed"/);
  say('done', '쿠폰 응답의 이름을 맞췄어요. 같은 순서로 다시 눌러 보니 나지 않아요');
  await page.getByText('다시 눌러 보니 나지 않아요').first().waitFor();
  await page.getByAltText('고친 뒤 화면').waitFor();
  await page.waitForTimeout(400);
  await shot('fixed');

  await page.getByRole('button', { name: '휴대폰' }).click();
  await page.waitForFunction(() => {
    const img = document.querySelector('.live-s img') as HTMLImageElement;
    return img.naturalHeight > img.naturalWidth;
  });
  await page.waitForTimeout(400);
  await shot('phone');
  assert.ok(drawn > 5, `그린 장 수 ${drawn}`);
  assert.deepEqual(errors, []);
});
