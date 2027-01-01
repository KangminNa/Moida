import assert from 'node:assert/strict';
import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { LaterPress } from '../hands';
import { clearHome } from './clear-home';
import { findNamed } from './page-find';
import { PageLater } from './page-later';
import { PageTab } from './page-tab';
import { PageView } from './page-view';
import { PageWire } from './page-wire';

// 멈춰 둔 보내기를 나중에 누르기 (docs/허브.md 8r장): 실제 Chromium. 브라우저가 없는 곳에서는 건너뛴다

const exe = process.env.MOIDA_HUB_BROWSER ?? '/opt/pw-browsers/chromium';
const skip = existsSync(exe) ? false : '브라우저가 없어요';
const PAGE = `<!doctype html><meta charset="utf-8"><title>새 메일</title>
<label>받는 사람 <input id="to"></label><label>제목 <input id="title"></label>
<div id="body" contenteditable role="textbox" aria-label="본문"></div>
<button onclick="send()">보내기</button><p id="out"></p>
<script>const send=()=>{ if(location.hash==='#ask'&&!confirm('보낼까요?'))return;
fetch('/send'+location.search,{method:'POST',body:to.value+'|'+title.value+'|'+body.innerText}).then(r=>out.textContent=r.ok?'보냈습니다':'')}</script>`;

let server: Server;
let chrome: ChildProcess;
let wire: PageWire;
let base = '';
const got: string[] = [];
const home = mkdtempSync(join(tmpdir(), 'page-later-'));

before(async () => {
  if (skip) return;
  server = createServer((req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    if (req.method !== 'POST') return res.end(PAGE);
    let body = '';
    req.on('data', (d) => {
      body += d;
    });
    req.on('end', () => {
      got.push(body);
      res.statusCode = req.url?.includes('no') ? 400 : 200;
      res.end();
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const profile = join(home, 'profile');
  const args = ['--headless=new', '--no-sandbox', '--no-first-run', '--remote-debugging-port=0'];
  chrome = spawn(exe, [...args, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
  const file = join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 200 && !wire; i++) {
    await sleep(100);
    const [port, path] = existsSync(file) ? readFileSync(file, 'utf8').split('\n') : [];
    const made =
      port && path ? await PageWire.open(`ws://127.0.0.1:${port}${path}`, 5000, () => {}) : null;
    if (made) wire = made;
  }
  assert.ok(wire, '브라우저가 켜지지 않았어요');
});

after(async () => {
  if (skip) return;
  wire.close();
  const gone = new Promise((done) => chrome.once('exit', done));
  // 바로 끄면 딸린 프로세스가 폴더에 더 쓴다. 스스로 닫게 하고 3초 뒤에도 있으면 끈다
  chrome.kill();
  const late = setTimeout(() => chrome.kill('SIGKILL'), 3000);
  await gone;
  clearTimeout(late);
  server.close();
  await clearHome(home);
});

const signal = () => AbortSignal.timeout(20_000);
const link = () => ({ open: wire, connect: async () => wire, used: () => {} });
const make = () => new PageLater(link(), () => {}, sleep);

/** 새 메일을 채우고 보내기 직전에 멈춘다 */
async function stopped(where = '/') {
  const { targetId } = await wire.send<{ targetId: string }>('Target.createTarget', {
    url: `${base}${where}`,
  });
  await sleep(400);
  const run = async (code: string) => {
    const tab = await PageTab.open(wire, targetId);
    const out = await tab.send<{ result: { value: unknown } }>('Runtime.evaluate', {
      expression: code,
    });
    await tab.close();
    return out.result.value;
  };
  await run(`to.value='김서연';title.value='주간 보고';body.innerText='이번 주 한 일'`);
  const tab = await PageTab.open(wire, targetId);
  const view = new PageView(
    tab,
    sleep,
    Date.now,
    () => [],
    () => true,
  );
  await view.settled(2000, signal());
  const [item] = view.page ? findNamed(view.page, '보내기', 'press') : [];
  assert.ok(item);
  const written = new Map([
    ['받는 사람', '김서연'],
    ['제목', '주간 보고'],
    ['본문', '이번 주 한 일'],
  ]);
  const at = (await PageLater.of(view, item, written)) as LaterPress;
  assert.ok(at);
  const photo = await at.photo();
  await tab.close();
  got.length = 0;
  return { at, run, photo };
}

test('화면이 그대로면 한 번 누르고, 멈춘 화면의 사진을 남긴다', { skip }, async () => {
  const { at, photo } = await stopped();
  assert.match(photo ?? '', /^data:image\/jpeg;base64,\/9j/);
  assert.equal(await make().press(at, signal()), 'sent');
  assert.deepEqual(got, ['김서연|주간 보고|이번 주 한 일']);
});

test('값 · 주소 · 단추가 달라졌거나 탭이 닫혔으면 누르지 않는다', { skip }, async () => {
  const changes = [
    `to.value='이민호'`,
    `body.innerText='이번 주 한 일 (고침)'`,
    `history.pushState({},'','/other')`,
    `document.body.append(Object.assign(document.createElement('button'),{textContent:'보내기'}))`,
    `document.querySelector('button').remove()`,
  ];
  for (const change of changes) {
    const { at, run } = await stopped();
    await run(change);
    assert.equal(await make().press(at, signal()), 'changed', change);
    assert.deepEqual(got, [], change);
  }
  const { at } = await stopped();
  await wire.send('Target.closeTarget', { targetId: at.tab });
  assert.equal(await make().press(at, signal()), 'changed');
  assert.equal(await make().show(at), false);
});

test('Moida의 화면이면 누르지 않는다', { skip }, async () => {
  const { at } = await stopped();
  const own = new PageLater(
    link(),
    () => {
      throw new Error('Moida의 화면');
    },
    sleep,
  );
  assert.equal(await own.press(at, signal()), 'changed');
  assert.deepEqual(got, []);
});

test('누른 뒤 사이트가 또 묻거나 거절하면 그렇다고 알린다', { skip }, async () => {
  const no = await stopped('/?no');
  assert.equal(await make().press(no.at, signal()), 'refused');
  assert.equal(got.length, 1);
  const ask = await stopped('/#ask');
  assert.equal(await make().press(ask.at, signal()), 'asks');
  assert.deepEqual(got, []);
});
