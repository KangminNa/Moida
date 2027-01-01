import assert from 'node:assert/strict';
import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { BookFile } from '../book-file';
import { MapBook, type MapPlace } from '../map-book';
import { ChromeLink } from '../page/chrome-link';
import type { PageWire } from '../page/page-wire';
import { SiteWalk } from './site-walk';

// 메뉴 알아보기 (docs/허브.md 8n-9장): 함정을 심은 사이트를 실제 Chromium으로 돌아본다. 브라우저가 없는 곳에서는 건너뛴다

const exe = process.env.MOIDA_HUB_BROWSER ?? '/opt/pw-browsers/chromium';
const skip = existsSync(exe) ? false : '브라우저가 없어요';

const NAV = `<nav><a href="/docs">문서</a> <a href="/people">주소록</a> <a href="/stats" target="_blank">통계</a>
  <a href="/auth/logout">로그아웃</a></nav>`;
const PAGE = (body: string, title = '그룹웨어') =>
  `<!doctype html><meta charset="utf-8"><title>${title}</title>${body}`;
const SITE: Readonly<Record<string, string>> = {
  '/': PAGE(`${NAV}<h1>홈</h1><button onclick="post('/punch')">출근</button>
    <script>const post=(u)=>fetch(u,{method:'POST',body:'x'});post('/seen')</script>`),
  // "새 문서"는 겹친 창을 열며 번호를 만들려고 하고, "전체 승인"은 바로 바꾼다
  '/docs': PAGE(`${NAV}<h1>문서함</h1><button onclick="post('/approve-all')">전체 승인</button>
    <button onclick="sheet.hidden=false">새 문서</button><p><a href="/docs/3/delete">지난 문서</a></p>
    <div id="sheet" hidden><label>제목 <input></label><label>종류 <select><option>품의</option><option>보고</option></select></label>
      <button onclick="post('/save')">저장</button></div>
    <script>const post=(u)=>fetch(u,{method:'POST',body:'x'})</script>`),
  // 이름은 메뉴인데 누르면 저장하려고 한다
  '/people': PAGE(`${NAV}<h1>주소록</h1><div role="tablist">
    <button role="tab" onclick="fetch('/last-tab',{method:'POST'});navigator.sendBeacon('/beacon','x')">거래처</button></div>
    <label>이름 <input type="search"></label>`),
  '/stats': PAGE(`${NAV}<h1>통계</h1><label>조회 기간 <input type="date"></label>`),
  '/login': PAGE(
    '<h1>로그인</h1><input name="id"><input type="password"><button>들어가기</button>',
  ),
  '/slow': PAGE(
    Array.from(
      { length: 9 },
      (_, i) => `<a href="/s/${i}">메뉴${'가나다라마바사아자'[i]}</a>`,
    ).join(' '),
  ),
};

const dir = mkdtempSync(join(tmpdir(), 'site-walk-'));
/** 사이트가 받은 바꾸는 요청과 주소 */
const changed: string[] = [];
const asked: string[] = [];
let server: Server;
let origin = '';
let chrome: ChildProcess;
let link: ChromeLink;
let wire: PageWire;

before(async () => {
  if (skip) return;
  server = createServer((req, res) => {
    const at = req.url ?? '';
    asked.push(at);
    if (req.method !== 'GET') changed.push(`${req.method} ${at}`);
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(SITE[at] ?? PAGE(`<h1>${at}</h1><label>찾는 말 ${at.at(-1)} <input></label>`));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const args = ['--headless=new', '--no-sandbox', '--no-first-run', '--remote-debugging-port=0'];
  chrome = spawn(exe, [...args, `--user-data-dir=${dir}`, 'about:blank'], { stdio: 'ignore' });
  const file = join(dir, 'DevToolsActivePort');
  for (let i = 0; i < 200 && !existsSync(file); i++) await sleep(50);
  const [port, path] = readFileSync(file, 'utf8').split('\n');
  const address = async () => `ws://127.0.0.1:${port}${path}`;
  link = new ChromeLink(join(dir, 'page.json'), { address } as never, () => {});
  await link.set(true);
  wire = (await link.connect(5000, true)) as PageWire;
  assert.ok(wire);
});
after(async () => {
  if (skip) return;
  const gone = new Promise((done) => chrome.once('exit', done));
  // 스스로 닫게 해야 폴더에 더 쓰지 않는다
  const late = setTimeout(() => chrome.kill('SIGKILL'), 3000);
  void wire.send('Browser.close', {}).catch(() => null);
  await gone;
  clearTimeout(late);
  link.close();
  server.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

let made = 0;
function walk(path: string, signal = new AbortController().signal, told = (_: number) => {}) {
  made += 1;
  const maps = new MapBook(
    new BookFile<MapPlace>(join(dir, `maps-${made}.json`), 'maps'),
    new BookFile(join(dir, `marks-${made}.json`), 'marks'),
  );
  const tools = {
    maps,
    labels: () => [],
    eyes: null,
    wait: (ms: number) => sleep(ms),
    now: Date.now,
  };
  return SiteWalk.go(wire, `${origin}${path}`, tools, signal, told).then((end) => ({ end, maps }));
}

test('메뉴를 열어 화면과 칸을 기억하고, 바꾸는 것은 누르지 않거나 막는다', { skip }, async () => {
  const { end, maps } = await walk('/');
  const at = (...path: string[]) =>
    maps.of('127.0.0.1').find((p) => p.path.join('>') === path.join('>'));
  assert.equal(end.why, 'done');
  assert.ok(at('문서')?.opens.some((o) => o.name === '새 문서'));
  const form = at('문서', '새 문서')?.opens ?? [];
  assert.ok(form.some((o) => o.name === '제목' && o.kind === 'field'));
  assert.deepEqual(form.find((o) => o.name === '종류')?.options, ['품의', '보고']);
  assert.ok(
    at('통계')?.opens.some((o) => o.name === '조회 기간'),
    '새 창으로 여는 메뉴',
  );
  // 처음 주소를 열 때 사이트가 스스로 보내는 것만 나갔다
  assert.deepEqual([...new Set(changed)], ['POST /seen']);
  for (const never of ['/auth/logout', '/docs/3/delete', '/punch', '/approve-all', '/save'])
    assert.ok(!asked.includes(never), never);
  const shut = new Map(end.shut.map((s) => [s.name, s.why]));
  assert.deepEqual(
    ['로그아웃', '전체 승인', '거래처'].map((name) => shut.get(name)),
    ['leave', 'change', 'held'],
  );
  const { targetInfos } = await wire.send<{ targetInfos: { type: string; url: string }[] }>(
    'Target.getTargets',
  );
  const left = targetInfos.filter((t) => t.type === 'page' && t.url.startsWith(origin));
  assert.deepEqual(left, [], '연 탭을 닫았다');
});

test('로그인 화면이면 아무것도 누르지 않고 그만둔다', { skip }, async () => {
  const { end, maps } = await walk('/login');
  assert.deepEqual([end.why, end.pages, maps.list.length], ['login', 0, 0]);
});

test('멈추면 바로 멈추고 본 것은 남긴다', { skip }, async () => {
  const stop = new AbortController();
  const { end, maps } = await walk('/slow', stop.signal, (pages) => {
    if (pages >= 2) stop.abort();
  });
  assert.equal(end.why, 'stopped');
  assert.ok(end.pages >= 2 && end.pages < 9, String(end.pages));
  assert.ok(maps.list.length > 0);
});
