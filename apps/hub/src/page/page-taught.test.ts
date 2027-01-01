import assert from 'node:assert/strict';
import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { BookFile } from '../book-file';
import type { DeskClient } from '../desktop/desk-client';
import { DesktopHand } from '../desktop/desktop-hand';
import { TAUGHT } from '../desktop/flight-sheet';
import type { VerbContext } from '../hands';
import { NoteBook } from '../note-book';
import { type Proof, RoutineBook, type RoutineStep } from '../routine-book';
import { EACH } from '../teach/teach-steps';
import { ChromeLink } from './chrome-link';
import { clearHome } from './clear-home';
import { readPage } from './page-answer';
import { PageWay } from './page-way';

// 사람이 보여 준 일을 다시 하기 (docs/허브.md 8r-2장): 연습용 경비 화면을 실제 Chromium으로 연다. 저장 단추의 이름은 저장 같지 않다

const exe = process.env.MOIDA_HUB_BROWSER ?? '/opt/pw-browsers/chromium';
const skip = existsSync(exe) ? false : '브라우저가 없어요';
const HOST = 'pay.example';
const html = `<!doctype html><meta charset="utf-8"><title>업무</title>
  <button onclick="side.hidden=false">경비</button>
  <div id="side" hidden><button onclick="openForm('개인')">개인 경비 쓰기</button> <button onclick="openForm('법인')">법인 경비 쓰기</button></div>
  <main id="main"></main><script>
  let who = '', shop = '';
  function openForm(name) {
    who = name;
    main.innerHTML = '<h1>' + name + ' 쓰기</h1><label>금액 <input id="won"></label> <a href="#guide">기록하기</a><ul>' +
      ['11월 한빛상사', '1월 한빛상사', '1월 두리'].map((n) => '<li><span>' + n + '</span> <button onclick="shop=\\'' + n + '\\'">선택</button></li>').join('') +
      '</ul><button onclick="save()">기록하기</button>';
  }
  function save() {
    const body = JSON.stringify([who, won.value, shop]);
    fetch('/saved', { method: 'POST', body }).then(() => { main.innerHTML = '<p>경비를 기록했습니다</p>'; });
  }</script>`;

const STEPS: readonly RoutineStep[] = [
  { press: '경비' },
  { press: '개인 경비 쓰기' },
  { type: '금액' },
  { press: EACH, each: true, row: true },
  { press: '기록하기', as: '단추' },
];
const home = mkdtempSync(join(tmpdir(), 'page-taught-'));
const saved: string[][] = [];
let server: Server;
let chrome: ChildProcess;
let base = '';
let address = '';

before(async () => {
  if (skip) return;
  server = createServer(async (req, res) => {
    if (req.method !== 'POST')
      return res.setHeader('content-type', 'text/html; charset=utf-8').end(html);
    let body = '';
    for await (const part of req) body += String(part);
    saved.push(JSON.parse(body) as string[]);
    return res.end('{}');
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://${HOST}:${(server.address() as AddressInfo).port}/`;
  const profile = join(home, 'profile');
  const flags = ['--headless=new', '--no-sandbox', '--no-first-run', '--no-proxy-server'];
  const map = `--host-resolver-rules=MAP ${HOST} 127.0.0.1`;
  const own = ['--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'];
  chrome = spawn(exe, [...flags, map, ...own], { stdio: 'ignore' });
  const file = join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 200 && !address; i++) {
    await sleep(100);
    const [port, path] = existsSync(file) ? readFileSync(file, 'utf8').split('\n') : [];
    if (port && path) address = `ws://127.0.0.1:${port}${path}`;
  }
  assert.ok(address, '브라우저가 켜지지 않았어요');
});

after(async () => {
  if (skip) return;
  const gone = new Promise((done) => chrome.once('exit', done));
  chrome.kill();
  const late = setTimeout(() => chrome.kill('SIGKILL'), 3000);
  await gone;
  clearTimeout(late);
  server.close();
  await clearHome(home);
});

const screen = (at: string): DeskClient => ({
  call: async (op) => {
    const w = { window: 'w1', app: 'chrome', title: '업무 - Google Chrome' };
    if (op === 'windows') return { windows: [{ ...w, front: true }] };
    if (op === 'front') return w;
    if (op === 'focus') return { front: true };
    if (op === 'url') return { url: at };
    if (op === 'tabs') return { tabs: [{ id: 't1', title: '업무', selected: true }] };
    if (op === 'thumb') return { gray: Buffer.alloc(96 * 60, 9).toString('base64') };
    if (op === 'cursor') return { x: 0, y: 0 };
    return {};
  },
  close: () => {},
});

let made = 0;
const bookOf = (proof: Proof | null = null) => {
  const book = new RoutineBook(new BookFile(join(home, `r-${++made}.json`), 'routines'));
  book.teach({ app: '', site: HOST }, '개인 경비 기록', STEPS, { proof });
  return book;
};

/** 그 화면을 열고 정한 답을 차례로 낸다 */
async function run(book: RoutineBook, goal: string, answers: readonly object[]) {
  const { port } = new URL(address);
  const open = `http://127.0.0.1:${port}/json/new?${encodeURI(base)}`;
  const { id } = (await (await fetch(open, { method: 'PUT' })).json()) as { id: string };
  await sleep(300);
  const told: string[] = [];
  const left = [...answers];
  const look = async () => JSON.stringify({ do: [], stuck: '화면으로도 못 했어요' });
  const eyes = { ready: true, models: ['fast'], open: () => ({ look, close: () => {} }) };
  const wait = (ms: number) => sleep(Math.min(ms, 600));
  const say = () => 'https://moida.example';
  const hand = new DesktopHand(screen(base), wait, () => {}, eyes, say);
  const link = new ChromeLink(join(home, `${id}.json`), { address: async () => address }, () => {});
  await link.set(true);
  const ask = async (text: string) => {
    told.push(text);
    return JSON.stringify(left.shift() ?? { do: [], stuck: '답이 없어요' });
  };
  const way = new PageWay(link, { model: 'words', open: () => ({ ask, close: () => {} }) });
  hand.whole.direct(way, null, null);
  const empty = <T>(key: string) => new BookFile<T>(join(home, `${id}-${key}.json`), key);
  hand.whole.notes.use(new NoteBook(empty('notes'), empty('features'), book));
  const ctx: VerbContext = {
    ...{ scriptId: id, chat: 'chat-1', signal: new AbortController().signal },
    ...{ allows: () => true, site: () => true },
    ask: async (what) => assert.fail(`사람에게 물었어요: ${what}`),
  };
  saved.length = 0;
  try {
    const out = (await hand.verbs.do?.run({ goal }, ctx)) as { done: boolean; log: string[] };
    return { ...out, told, saved: [...saved] };
  } finally {
    link.close();
    await fetch(`http://127.0.0.1:${port}/json/close/${id}`);
  }
}

const all = (list: readonly object[], rest = '없음') => ({
  ...{ say: '이어서 하기', do: list, rest, done: false, name: '개인 경비 기록' },
});
const END = { say: '기록된 것을 확인함', do: [], done: true, name: '개인 경비 기록' };
const won = (text: string) => ({ fill: [{ n: '금액', text }] });
const UP = { press: '기록하기', as: '단추' };
const goal = '개인 경비로 7000원을 1월 한빛상사로 기록해줘';

test('보여 준 차례를 주고, 모델이 빠뜨린 앞의 누르기는 앱이 채운다. 줄은 적힌 말로 고른다', {
  skip,
}, async () => {
  // "개인 경비 쓰기"를 빠뜨렸고, "1월 한빛상사"는 "11월 한빛상사" 안에도 있고, "기록하기"는 링크와 단추 둘이다
  const acts = [{ press: '경비' }, won('7000'), { row: '1월 한빛상사' }, UP];
  const book = bookOf();
  const out = await run(book, goal, [all(acts), END]);
  assert.equal(out.done, true, JSON.stringify(out.log));
  assert.deepEqual(out.saved, [['개인', '7000', '1월 한빛상사']]);
  assert.ok(out.told[0]?.includes(TAUGHT));
  assert.equal(out.told.length, 2);
  const [r] = book.list;
  assert.deepEqual([r?.steps, r?.taught], [STEPS, true], '해내도 보여 준 차례를 바꾸지 않는다');
});

test('옆에 이름이 비슷하고 할 일에 맞는 것이 있으면 누르기 전에 한 번 더 보게 한다', {
  skip,
}, async () => {
  const head = [{ press: '경비' }, { press: '개인 경비 쓰기' }];
  const rest = [won('5000'), { row: '1월 두리' }, UP];
  const out = await run(bookOf(), '법인 경비로 5000원을 1월 두리로 기록해줘', [
    all([...head, ...rest]),
    all([{ press: '법인 경비 쓰기' }, ...rest]),
    END,
  ]);
  assert.match(out.told[1] ?? '', /"개인 경비 쓰기" 옆에 "법인 경비 쓰기"/);
  assert.deepEqual(out.saved, [['법인', '5000', '1월 두리']]);
});

test('보여 줄 때 본 결과 글이 나오면 한 번만 묻고 끝낸다', { skip }, async () => {
  // 그 결과 글의 모습은 해 본 일에서 가져온다
  const acts = [
    ...[{ press: '경비' }, { press: '개인 경비 쓰기' }, won('7000')],
    ...[{ row: '1월 한빛상사' }, UP],
  ];
  const plain = new RoutineBook(new BookFile(join(home, `r-${++made}.json`), 'routines'));
  await run(plain, goal, [all(acts), END]);
  const proof = plain.list[0]?.proof;
  assert.deepEqual(proof?.lines, ['경비를 기록했습니다']);
  const out = await run(bookOf({ ...proof, n: 2 }), goal, [all(acts, '목록에 있는지 확인')]);
  assert.equal(out.done, true, JSON.stringify(out.log));
  assert.equal(out.told.length, 1);
  assert.deepEqual(out.saved, [['개인', '7000', '1월 한빛상사']]);
});

test('됐는지 보는 것만 남았다고 적으면 남은 일이 없는 것이다', () => {
  const last = (rest: string) => readPage(JSON.stringify({ do: [{ press: '저장' }], rest }))?.last;
  for (const rest of ['없음', '목록에 있는지 확인', '저장 결과 확인하기.'])
    assert.equal(last(rest), true, rest);
  for (const rest of ['', '연장 근무도 저장', '저장하고 결과 확인', '제목, 결과 확인'])
    assert.equal(last(rest), false, rest);
});
