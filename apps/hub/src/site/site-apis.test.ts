import assert from 'node:assert/strict';
import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { HandError, type VerbContext } from '../hands';
import { ChromeLink } from '../page/chrome-link';
import { Protocol } from '../protocol';
import { ApiJudge } from './api-judge';
import { type SaveCard, SiteApis } from './site-apis';
import { SiteBook } from './site-book';

// 사이트의 읽기 API 배우고 부르기 (docs/허브.md 8o장): 실제 Chromium의 로그인된 탭으로. 모델만 테스트용이다.
// 브라우저가 없는 곳에서는 건너뛴다

const exe = process.env.MOIDA_HUB_BROWSER ?? '/opt/pw-browsers/chromium';
const skip = existsSync(exe) ? false : '브라우저가 없어요';
const home = mkdtempSync(join(tmpdir(), 'site-apis-'));
const COOKIE = 'sid=cookie-secret-1';
const TOKEN = 'page-token-secret-2';

const PAGE = `<!doctype html><meta charset="utf-8"><meta name="csrf" content="${TOKEN}"><title>쪽지</title>
<script>
const get = (u) => fetch(u, { headers: { 'X-Csrf': document.querySelector('meta[name=csrf]').content } }).then((r) => r.json());
get('/api/notes?page=1').then(async (d) => { for (const n of d.items) await get('/api/notes/' + n.id); });
fetch('/api/notes/11/delete', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } });
</script>`;

let server: Server;
let chrome: ChildProcess;
let link: ChromeLink;
let site = '';
/** 사람이 보고 있는 탭 */
let session = '';
let deletes = 0;
/** 사이트가 바뀐 모습 */
let mode: 'same' | 'renamed' | 'logout' = 'same';

before(async () => {
  if (skip) return;
  server = createServer((req, res) => {
    const url = req.url ?? '/';
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (url === '/') {
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'set-cookie': `${COOKIE}; HttpOnly`,
      });
      return res.end(PAGE);
    }
    if (url.endsWith('/delete')) {
      deletes++;
      return json(200, { ok: true });
    }
    const inside = req.headers.cookie?.includes(COOKIE) && req.headers['x-csrf'] === TOKEN;
    if (!inside || mode === 'logout') return json(401, { error: 'login' });
    const title = mode === 'renamed' ? 'subject' : 'title';
    if (url.startsWith('/api/notes?'))
      return json(200, {
        items: [11, 12].map((id) => ({ id, [title]: `쪽지 ${id}`, from: '민지' })),
      });
    const id = Number(url.split('/').at(-1));
    if (/^\/api\/notes\/\d+$/.test(url)) return json(200, { id, text: `본문 ${id}`, from: '민지' });
    json(404, {});
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  site = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  const profile = join(home, 'profile');
  const flags = ['--headless=new', '--no-sandbox', '--no-first-run', '--remote-debugging-port=0'];
  chrome = spawn(exe, [...flags, `--user-data-dir=${profile}`, 'about:blank'], {
    stdio: 'ignore',
  });
  const file = join(profile, 'DevToolsActivePort');
  let address = '';
  for (let i = 0; i < 200 && !address; i++) {
    await sleep(100);
    const [port, path] = existsSync(file) ? readFileSync(file, 'utf8').split('\n') : [];
    if (port && path) address = `ws://127.0.0.1:${port}${path}`;
  }
  assert.ok(address, '브라우저가 켜지지 않았어요');
  link = new ChromeLink(join(home, 'page.json'), { address: async () => address }, () => {});
  await link.set(true);
  const wire = await link.connect(5000, true);
  assert.ok(wire);
  const { targetId } = await wire.send('Target.createTarget', { url: `http://${site}/` });
  const tab = await wire.send('Target.attachToTarget', { targetId, flatten: true });
  session = String(tab.sessionId);
  await sleep(500);
});

after(async () => {
  if (!skip) {
    link.close();
    const gone = new Promise((done) => chrome.once('exit', done));
    chrome.kill('SIGKILL');
    await gone;
    server.close();
  }
  rmSync(home, { recursive: true, force: true, maxRetries: 5 });
});

const ctx = { signal: new AbortController().signal } as VerbContext;
const code = (want: string) => (e: unknown) => e instanceof HandError && e.code === want;

/** 앱 하나: 정한 답을 내는 모델과 사람 */
function app(mark: string, over: { says?: string | null; yes?: boolean } = {}) {
  const asked: string[] = [];
  const cards: SaveCard[] = [];
  const checked: string[] = [];
  const says = over.says === undefined ? '{"1":"read","2":"read"}' : over.says;
  const judge = new ApiJudge(() => ({
    ask: async (content) => {
      asked.push(String(content));
      return says;
    },
    close: () => {},
  }));
  const consent = async (card: SaveCard) => {
    cards.push(card);
    return over.yes ?? true;
  };
  const apis = new SiteApis({ link, judge, consent });
  const book = new SiteBook(home, mark);
  apis.use(book);
  const check = (url: string) => void checked.push(new URL(url).host);
  // biome-ignore lint/suspicious/noExplicitAny: 도구의 결과를 읽는 테스트
  type Out = Record<string, any>;
  const learn = (step: string, picks?: object[]) =>
    apis.learn({ site, step, picks }, ctx, check) as Promise<Out>;
  const call = (args: object) => apis.call({ site, ...args }, ctx, check) as Promise<Out>;
  return { apis, book, asked, cards, checked, learn, call };
}

/** 열린 탭을 새로 고치고 오간 요청에서 후보를 얻는다 */
async function hear(a: ReturnType<typeof app>) {
  assert.equal((await a.learn('start')).tabs, 1);
  await link.open?.send('Page.reload', {}, session);
  await sleep(1000);
  const looked = await a.learn('look');
  const { candidates } = JSON.parse(looked.read) as {
    candidates: { candidate: number; url: string; inputs: { name: string }[]; fields: string[] }[];
  };
  const list = candidates.find((c) => c.url.endsWith('/api/notes'));
  const one = candidates.find((c) => c.url.includes('/api/notes/{'));
  assert.ok(list && one, JSON.stringify(looked));
  const picks = [
    {
      candidate: list.candidate,
      name: '쪽지 목록',
      what: '받은 쪽지의 제목',
      fields: ['items[].id', 'items[].title'],
    },
    { candidate: one.candidate, name: '쪽지 읽기', what: '쪽지 하나의 글', fields: ['text'] },
  ];
  return { looked, picks, input: one.inputs[0]?.name ?? '' };
}

test('배우고 저장하고 부른다. 바꾸는 요청 · 쿠키 · 토큰 · 읽은 글은 저장되지 않는다', {
  skip,
}, async () => {
  mode = 'same';
  const a = app('all');
  await assert.rejects(a.learn('look'), code('ambiguous'), 'start가 먼저');
  const { looked, picks, input } = await hear(a);
  assert.ok(looked.dropped.some((d: { path: string }) => d.path.includes('delete')));
  await assert.rejects(
    a.learn('save', [{ ...picks[0], fields: ['items[].no'] }]),
    code('ambiguous'),
  );

  const before = deletes;
  assert.deepEqual((await a.learn('save', picks)).saved, ['쪽지 목록', '쪽지 읽기']);
  assert.deepEqual(a.cards[0]?.names, ['쪽지 목록', '쪽지 읽기']);
  assert.equal(a.asked.length, 1, '한 번에 묻는다');
  for (const secret of ['cookie-secret-1', TOKEN, '본문 11', '민지'])
    assert.equal(JSON.stringify(a.book.list).includes(secret), false, secret);
  assert.equal(a.asked[0]?.includes(TOKEN), false, '모델에게도 토큰은 가지 않는다');
  for (const saved of a.book.list) assert.deepEqual(Protocol.problemsOf('siteApi', saved), []);

  assert.deepEqual(
    (await a.call({})).apis.map((x: { name: string }) => x.name),
    ['쪽지 목록', '쪽지 읽기'],
  );
  const list = JSON.parse((await a.call({ api: '쪽지 목록' })).read);
  assert.deepEqual(list.items[1], { id: 12, title: '쪽지 12' }, '고른 칸만');
  assert.deepEqual(JSON.parse((await a.call({ api: '쪽지 읽기', args: { [input]: 12 } })).read), {
    text: '본문 12',
  });
  assert.equal(deletes, before, '배운 뒤로 지우기를 보내지 않았다');
  assert.ok(a.checked.every((host) => host === site));
  await assert.rejects(a.call({ api: '없는 것' }), code('ambiguous'));
  await assert.rejects(a.call({ api: '쪽지 읽기' }), code('ambiguous'), '넣는 값이 없다');

  mode = 'renamed';
  await assert.rejects(a.call({ api: '쪽지 목록' }), code('stale_target'));
  mode = 'logout';
  await assert.rejects(a.call({ api: '쪽지 목록' }), code('login_needed'));
  mode = 'same';
});

test('모델이 답하지 않거나 바꾼다고 하면, 사람이 싫다고 하면 저장하지 않는다', {
  skip,
}, async () => {
  mode = 'same';
  const silent = app('silent', { says: null });
  const first = await hear(silent);
  await assert.rejects(silent.learn('save', first.picks), code('timeout'));
  assert.equal(silent.cards.length, 0, '사람에게 묻기 전에 멈춘다');

  const doubt = app('doubt', { says: '{"1":"read","2":"change"}' });
  const second = await hear(doubt);
  const out = await doubt.learn('save', second.picks);
  assert.deepEqual([out.saved, out.refused[0].name], [['쪽지 목록'], '쪽지 읽기']);

  const no = app('no', { yes: false });
  const third = await hear(no);
  await assert.rejects(no.learn('save', third.picks), code('declined'));
  assert.deepEqual([silent.book.list.length, no.book.list.length], [0, 0]);
});
