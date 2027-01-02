import assert from 'node:assert/strict';
import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, type TestContext, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { type Browser, chromium, type Page } from 'playwright-core';
import { BookFile } from '../book-file';
import { type IconLabel, LabelBook } from '../label-book';
import { MapBook } from '../map-book';
import { ChromeLink } from '../page/chrome-link';
import { clearHome } from '../page/clear-home';
import { RoutineBook } from '../routine-book';
import { HubTeach } from './hub-teach';
import type { FrontNow } from './teach-front';
import { teachPress } from './teach-press';
import type { TeachView } from './teach-view';

// 한 번 보여 주면 배운다 (docs/허브.md 8r-2장): 사람의 손은 playwright가 실제 Chromium에서 대신한다. 브라우저가 없는 곳에서는 건너뛴다

const exe = process.env.MOIDA_HUB_BROWSER ?? '/opt/pw-browsers/chromium';
const skip = existsSync(exe) ? false : '브라우저가 없어요';

const FORM = `<!doctype html><meta charset="utf-8"><title>그룹웨어</title>
<button onclick="box.hidden=false">부재</button> <a id="out" href="">급여</a>
<button id="bare" onclick="this.dataset.on=1"><svg width="20" height="20"><path d="M2 2h16v16H2z"/></svg></button>
<form id="box" hidden onsubmit="event.preventDefault();fetch('/save',{method:'POST',body:'x'}).then(()=>{said.textContent='임시 보관했습니다'})">
<label>구분 <select id="kind"><option>연차</option><option>반차</option><option>외근</option></select></label>
<label>사유 <input id="why"></label><label>비밀번호 <input id="pw" type="password"></label>
<button>임시 보관</button></form><p id="said" role="status"></p>
<script>out.href='http://localhost:'+location.port+'/pay'</script>`;

const WHY = '비밀스러운 사유 7788';
const PW = 'hunter2-hunter2';
/** 이어서 하는 것 보기는 teach-after.test.ts */
const AFTER = { done: () => {}, close: () => {}, ok: () => {} };
const dir = mkdtempSync(join(tmpdir(), 'hub-teach-'));
let server: Server;
let origin = '';
let chrome: ChildProcess;
let link: ChromeLink;
let person: Browser;

before(async () => {
  if (skip) return;
  server = createServer((_req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(FORM);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const args = ['--headless=new', '--no-sandbox', '--no-first-run', '--remote-debugging-port=0'];
  chrome = spawn(exe, [...args, `--user-data-dir=${join(dir, 'chrome')}`, 'about:blank'], {
    stdio: 'ignore',
  });
  const file = join(dir, 'chrome', 'DevToolsActivePort');
  for (let i = 0; i < 200 && !existsSync(file); i++) await sleep(50);
  const [port, path] = readFileSync(file, 'utf8').split('\n');
  const address = async () => `ws://127.0.0.1:${port}${path}`;
  link = new ChromeLink(join(dir, 'page.json'), { address } as never, () => {});
  person = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
});

after(async () => {
  await person?.close();
  link?.close();
  chrome?.kill();
  server?.close();
  clearHome(dir);
});

/** 책 셋과 보는 세션 하나. front가 사람이 보고 있는 창이다 */
async function made(t: TestContext, name: string) {
  const at = <T>(kind: string) => new BookFile<T>(join(dir, `${name}-${kind}.json`), kind);
  const books = {
    routines: new RoutineBook(at('routines')),
    labels: new LabelBook(at('labels')),
    maps: new MapBook(at('maps'), at('icons')),
  };
  const [context] = person.contexts();
  const page = (await context?.newPage()) as Page;
  page.setDefaultTimeout(5000);
  await page.goto(`${origin}/leave?sid=77`);
  const here: FrontNow = { window: 'w1', url: page.url(), title: '그룹웨어' };
  const so: { front: FrontNow; now: () => number; last: TeachView | null; ready: number } = {
    ...{ front: null, now: Date.now, last: null, ready: 0 },
  };
  const teach = new HubTeach({
    wire: async () => {
      await link.set(true);
      return link.connect(5000, true);
    },
    alive: () => link.open !== null,
    used: () => {},
    check: (url) => {
      if (url.includes('moida.test')) throw new Error('콘솔');
    },
    labels: (): readonly IconLabel[] => [],
    eyes: null,
    front: async () => so.front,
    wait: (ms) => sleep(Math.min(ms, 150)),
    now: () => so.now(),
  });
  teach.changed = (view) => {
    so.last = view;
  };
  teach.ready = () => {
    so.ready++;
  };
  teach.use(books);
  t.after(async () => {
    teach.stop();
    await page.close();
  });
  const until = async (ok: (v: TeachView) => boolean) => {
    for (let i = 0; i < 100; i++) {
      if (so.last && ok(so.last)) return so.last;
      await sleep(60);
    }
    return assert.fail(`기다린 모습이 오지 않았다: ${JSON.stringify(so.last?.now)}`);
  };
  return { teach, books, page, here, so, until };
}

const saved = (name: string) =>
  readdirSync(dir)
    .filter((f) => f.startsWith(`${name}-`))
    .map((f) => readFileSync(join(dir, f), 'utf8'))
    .join('\n');

test('시작하면 앞 창을 따라가고, 보여 준 차례만 남는다. 쓴 글과 비밀번호는 남지 않는다', {
  skip,
}, async (t) => {
  const { teach, page, here, so, until } = await made(t, 'all');
  assert.equal(teach.start('', 'chat-1'), true);
  assert.equal(teach.start('다른 일'), false, '한 번에 하나만');
  await until((v) => v.now?.state === 'find');
  so.front = 'private';
  await until((v) => !!v.now?.hint.includes('시크릿'));
  so.front = { window: 'w0', url: 'https://moida.test/admin', title: 'Moida' };
  await until((v) => !!v.now?.hint.includes('Moida 화면'));
  so.front = here;
  await until((v) => v.now?.state === 'watch');
  // 앱을 앞으로 가져와도 보던 탭을 그대로 본다
  so.front = null;
  await sleep(400);
  await page.getByRole('button', { name: '부재' }).click();
  await until((v) => v.now?.lines[0] === '부재 누르기');
  await page.locator('#kind').focus();
  await page.keyboard.press('ArrowDown');
  await until((v) => v.now?.lines[1] === '구분에서 반차 고르기');
  await page.locator('#why').click();
  await page.keyboard.type(WHY);
  await page.locator('#pw').click();
  await page.keyboard.type(PW);
  await page.getByRole('button', { name: '임시 보관' }).click();
  await page.getByText('임시 보관했습니다').waitFor();
  await sleep(300);
  teachPress(teach, AFTER, { do: 'done' });
  const { shown, items } = await until((v) => v.now === null && v.shown !== null);
  assert.equal(so.ready, 1);
  const [item] = items;
  assert.equal(item?.id, shown?.id);
  assert.equal(item?.name, '부재 · 임시 보관');
  assert.equal(item?.url, `${origin}/leave`);
  assert.equal(item?.proof, '임시 보관했습니다');
  assert.deepEqual(
    item?.lines.map((l) => [l.on, l.what, l.pick]),
    [
      ['부재', '누르기', null],
      ['구분', '반차 고르기', 'same'],
      ['사유', '쓰기', 'each'],
      ['임시 보관', '누르기', null],
    ],
  );
  assert.equal(shown?.chatId, 'chat-1');
  assert.deepEqual(shown?.notes, ['비밀번호 칸은 보지 않았어요']);
  assert.match(shown?.photo ?? '', /^data:image\/jpeg;base64,/);
  const kept = saved('all');
  assert.ok(kept.includes('임시 보관했습니다'));
  for (const no of [WHY, PW, 'sid=77', 'data:image']) assert.ok(!kept.includes(no), no);

  // 눌러서 · 말로 고치고, 지운다
  teachPress(teach, AFTER, { do: 'flip', id: item?.id ?? '', n: 2, to: 'each' });
  assert.equal(teach.items[0]?.lines[1]?.pick, 'each');
  const next = teach.fix(item?.id ?? '', [{ n: 3, to: 'same', text: '개인 사정' }], {
    rename: '반차 내기',
  });
  assert.equal(next.name, '반차 내기');
  assert.equal(so.last?.shown?.id, next.id);
  assert.equal(teach.items.length, 1);
  teachPress(teach, AFTER, { do: 'drop', id: next.id });
  assert.deepEqual([so.last?.items, so.last?.shown], [[], null]);
});

test('다른 사이트로 옮겨 가면 거기서 스스로 끝나고 알린다', { skip }, async (t) => {
  const { teach, page, here, so, until } = await made(t, 'away');
  so.front = here;
  teach.start('급여 보기');
  await until((v) => v.now?.state === 'watch');
  await page.getByRole('button', { name: '부재' }).click();
  await until((v) => v.now?.lines.length === 1);
  await page.getByRole('link', { name: '급여' }).click();
  const { shown, items } = await until((v) => v.now === null && v.shown !== null);
  assert.match(shown?.notes[0] ?? '', /거기까지 봤어요 \(localhost\)/);
  assert.equal(shown?.photo, null, '옮겨 간 곳은 찍지 않는다');
  assert.equal(items[0]?.site, '127.0.0.1');
});

test('이름을 못 읽은 아이콘은 알려 준 이름으로 다음에도 찾는다', { skip }, async (t) => {
  const { teach, books, page, here, so, until } = await made(t, 'icon');
  so.front = here;
  teach.start('네모 누르기');
  await until((v) => v.now?.state === 'watch');
  await page.locator('#bare').click();
  await until((v) => v.now?.lines.length === 1);
  teach.done();
  const { items, shown } = await until((v) => v.now === null && v.shown !== null);
  assert.equal(items[0]?.lines[0]?.unread, true);
  assert.ok(shown?.notes.some((n) => n.includes('이름을 못 읽은')));
  const now = teach.fix(items[0]?.id ?? '', [{ n: 1, to: 'name', text: '네모' }]);
  assert.deepEqual([now.lines[0]?.on, now.lines[0]?.unread], ['네모', false]);
  assert.equal(books.labels.list[0]?.name, '네모');
});

test('그만두거나 아무것도 하지 않으면 남지 않는다', { skip }, async (t) => {
  const { teach, page, here, so, until } = await made(t, 'quit');
  so.front = here;
  teach.start('그만둘 일');
  await until((v) => v.now?.state === 'watch');
  await page.getByRole('button', { name: '부재' }).click();
  await until((v) => v.now?.lines.length === 1);
  teachPress(teach, AFTER, { do: 'quit' });
  await until((v) => v.now === null);
  assert.deepEqual([so.last?.items, so.last?.shown, so.last?.error], [[], null, null]);
  teach.start('');
  await until((v) => v.now?.state === 'watch');
  so.now = () => Date.now() + 6 * 60_000;
  const { error } = await until((v) => v.now === null);
  assert.match(error ?? '', /보여 준 동작이 없어서/);
});

test('Moda의 화면 일이 끝나기를 기다린 뒤 보고, 그 사이 그만두면 시작하지 않는다', async () => {
  let go: () => void = () => {};
  const gate = new Promise<void>((done) => {
    go = done;
  });
  let wired = 0;
  const teach = new HubTeach({
    wire: async () => {
      wired++;
      return null;
    },
    ...{ alive: () => true, used: () => {}, check: () => {}, labels: () => [], eyes: null },
    ...{ front: async () => null, wait: async () => {}, now: Date.now },
  });
  teach.alone = (run) => gate.then(run);
  const seen: (TeachView['now'] | string | null)[] = [];
  teach.changed = (v) => seen.push(v.now?.state ?? v.error);
  const file = <T>(kind: string) => new BookFile<T>(join(dir, `gate-${kind}.json`), kind);
  teach.use({
    routines: new RoutineBook(file('r')),
    labels: new LabelBook(file('l')),
    maps: new MapBook(file('m'), file('i')),
  });
  teach.start('첫 일');
  teach.stop();
  go();
  await sleep(20);
  assert.equal(wired, 0);
  teach.start('둘째 일');
  await sleep(20);
  assert.equal(wired, 1);
  assert.deepEqual(seen.slice(0, 3), [null, 'wait', null]);
  assert.match(String(seen.at(-1)), /Chrome에 연결하지 못했어요/);
});
