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
import type { DeskClient } from '../desktop/desk-client';
import { DesktopHand } from '../desktop/desktop-hand';
import { FlightSheet } from '../desktop/flight-sheet';
import type { VerbContext } from '../hands';
import { NoteBook } from '../note-book';
import { RoutineBook } from '../routine-book';
import { ChromeLink } from './chrome-link';
import { PageCheck } from './page-check';
import { PageWay } from './page-way';

// 저장 앞의 확인과 결과 글 (docs/허브.md 8n-7장): 연습용 근무 신청 화면을 실제 Chromium으로 연다. 주소 끝의 이름이 화면의 버릇이다

const exe = process.env.MOIDA_HUB_BROWSER ?? '/opt/pw-browsers/chromium';
const skip = existsSync(exe) ? false : '브라우저가 없어요';
const HOST = 'erp.example';

const html = (trap: string) => `<!doctype html><meta charset="utf-8"><title>업무</title>
  <nav><button onclick="menu('결재함', '문서함')">결재</button> <button onclick="menu('${trap === 'moved' ? '외근 등록' : '외근 신청'}')">근무</button></nav>
  <div id="side"></div><main id="main"></main>
  <script>
  const TRAP = '${trap}';
  function menu(...names) {
    main.innerHTML = '';
    side.innerHTML = names.map((n) => '<button onclick="openForm(this.textContent)">' + n + '</button>').join('');
  }
  function openForm(name) {
    if (!name.startsWith('외근')) { main.innerHTML = '<p>' + name + '에 문서가 없습니다</p>'; return; }
    main.innerHTML = '<h1>외근 쓰기</h1>' + (TRAP === 'old' ? '<p>외근을 저장했습니다</p>' : '') +
      '<label>날짜 <input id="day" type="date"></label>' +
      '<label>종류 <select id="kind" onchange="if (TRAP === \\'reset\\') day.value = \\'\\'"><option>교육</option><option>고객 방문</option><option>전시회</option></select></label>' +
      '<label>사유 <input id="why"' + (TRAP === 'cut' ? ' maxlength="4"' : '') + '></label><p id="note"></p><button onclick="save()">저장</button>';
  }
  function save() {
    if (TRAP === 'fail') { note.textContent = '저장하지 못했습니다'; return; }
    if (TRAP === 'old') return;
    const sent = [day.value, kind.value, why.value];
    if (TRAP !== 'flash') fetch('/saved/' + TRAP, { method: 'POST', body: JSON.stringify(sent) });
    if (TRAP === 'stay') { day.value = ''; why.value = ''; note.textContent = '외근을 저장했습니다'; return; }
    if (TRAP === 'gone') side.innerHTML = '';
    main.innerHTML = '<p>외근을 저장했습니다</p>' + (TRAP === 'warn' ? '<p>마감된 달이라 반려될 수 있습니다</p>' : '');
    if (TRAP === 'flash') setTimeout(() => { main.innerHTML = '<p>외근을 저장했습니다</p><p>연결이 끊겨 되돌렸습니다</p>'; }, 900);
  }
  </script>`;

let server: Server;
let chrome: ChildProcess;
let base = '';
let address = '';
const saved: Record<string, string[][]> = {};
const home = mkdtempSync(join(tmpdir(), 'page-proof-'));

before(async () => {
  if (skip) return;
  server = createServer(async (req, res) => {
    const [, at = '', trap = ''] = (req.url ?? '').split('/');
    res.setHeader('content-type', 'text/html; charset=utf-8');
    if (at !== 'saved') return res.end(html(at));
    let body = '';
    for await (const part of req) body += String(part);
    saved[trap] = [...(saved[trap] ?? []), JSON.parse(body) as string[]];
    res.end();
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://${HOST}:${(server.address() as AddressInfo).port}/`;
  const profile = join(home, 'profile');
  const flags = ['--headless=new', '--no-sandbox', '--no-first-run', '--no-proxy-server'];
  const map = `--host-resolver-rules=MAP ${HOST} 127.0.0.1`;
  chrome = spawn(
    exe,
    [...flags, map, '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'],
    { stdio: 'ignore' },
  );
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
  chrome.kill('SIGKILL');
  await gone;
  server.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 20 });
});

class Screen implements DeskClient {
  constructor(private readonly at: string) {}
  async call(op: string): Promise<unknown> {
    const w = { window: 'w1', app: 'chrome', title: '업무 - Google Chrome' };
    if (op === 'windows') return { windows: [{ ...w, front: true }] };
    if (op === 'front') return w;
    if (op === 'focus') return { front: true };
    if (op === 'url') return { url: this.at };
    if (op === 'tabs') return { tabs: [{ id: 't1', title: '업무', selected: true }] };
    if (op === 'thumb') return { gray: Buffer.alloc(96 * 60, 9).toString('base64') };
    if (op === 'cursor') return { x: 0, y: 0 };
    if (op === 'screen')
      return {
        ...{ type: 'image/jpeg', image: 'shot', width: 1000, height: 500 },
        monitor: { n: 1, x: 0, y: 0, w: 1000, h: 500 },
      };
    return {};
  }
  close(): void {}
}

let made = 0;
const newBook = () =>
  new RoutineBook(new BookFile(join(home, `routines-${++made}.json`), 'routines'));

/** 그 버릇의 화면을 열고 정한 답을 차례로 낸다. 묻는 사람은 없어야 한다 */
async function run(book: RoutineBook, trap: string, goal: string, answers: readonly object[]) {
  const at = `${base}${trap}`;
  const { port } = new URL(address);
  const open = `http://127.0.0.1:${port}/json/new?${encodeURI(at)}`;
  const { id } = (await (await fetch(open, { method: 'PUT' })).json()) as { id: string };
  await sleep(300);
  const told: string[] = [];
  const left = [...answers];
  const look = async () => JSON.stringify({ do: [], stuck: '화면으로도 못 했어요' });
  const eyes = { ready: true, models: ['fast'], open: () => ({ look, close: () => {} }) };
  const wait = (ms: number) => sleep(Math.min(ms, 600));
  const hand = new DesktopHand(
    new Screen(at),
    wait,
    () => {},
    eyes,
    () => 'https://moida.example',
  );
  const link = new ChromeLink(join(home, `${id}.json`), { address: async () => address }, () => {});
  await link.set(true);
  const ask = async (text: string) => {
    told.push(text);
    return JSON.stringify(left.shift() ?? { do: [], stuck: '답이 없어요' });
  };
  hand.whole.direct(
    new PageWay(link, { model: 'words', open: () => ({ ask, close: () => {} }) }),
    null,
    null,
  );
  const empty = <T>(key: string) => new BookFile<T>(join(home, `${id}-${key}.json`), key);
  hand.whole.notes.use(new NoteBook(empty('notes'), empty('features'), book));
  const ctx: VerbContext = {
    ...{ scriptId: id, chat: 'chat-1', signal: new AbortController().signal },
    ...{ allows: () => true, site: () => true },
    ask: async (what) => assert.fail(`사람에게 물었어요: ${what}`),
  };
  delete saved[trap];
  try {
    const out = (await hand.verbs.do?.run({ goal }, ctx)) as { done: boolean; log: string[] };
    return { ...out, told, saved: saved[trap] ?? [] };
  } finally {
    link.close();
    await fetch(`http://127.0.0.1:${port}/json/close/${id}`);
  }
}

const NAME = '외근 저장';
const press = (at: string) => ({ press: at });
const pick = (text: string) => ({ choose: { n: '종류', text } });
const fill = (n: string, text: string) => ({ fill: [{ n, text }] });
/** 할 일을 한 번에 적은 답 */
const all = (list: readonly object[], more = {}) => ({
  ...{ say: '이어서 하기', do: list, rest: '없음', done: false, name: NAME },
  ...more,
});
const END = { say: '저장된 것을 확인함', do: [], done: true, name: NAME };
const way = [press('근무'), press('외근 신청')];
const steps = (day: string, kind: string, why: string) => [
  ...[...way, fill('날짜', day), pick(kind), fill('사유', why)],
  press('저장'),
];
const ASK = steps('2027-01-08', '고객 방문', '설치 점검 방문');
const RIGHT = ['2027-01-08', '고객 방문', '설치 점검 방문'];
const goal = '2027년 1월 8일 고객 방문 외근을 저장해줘. 사유는 설치 점검 방문';

/** 헛누르며 처음 해내고, 배운 차례로 한 번 더 한 책 */
async function learned(): Promise<RoutineBook> {
  const book = newBook();
  const lost = [press('결재'), press('문서함')];
  const first = [...lost, ...steps('2027-01-04', '전시회', '신제품 보기')];
  await run(book, 'ok', '처음', [all(first), END]);
  assert.equal(book.list[0]?.steps.length, 6, '헛누른 둘을 뺐다');
  assert.equal(book.list[0]?.full?.length, 8);
  const again = await run(book, 'ok', '두 번째', [
    all(steps('2027-01-05', '교육', '안전 교육 참석')),
    END,
  ]);
  assert.equal(again.told.length, 2, '한 번 본 글은 아직 믿지 않는다');
  return book;
}

test('쉼표나 단위가 붙은 값은 같고, 잘리거나 자리가 늘어난 값은 다르다', () => {
  for (const [text, now] of [
    ['31200', '31,200원'],
    ['31200', '31,200.00'],
    ['2027-01-08', '2027. 01. 08. (금)'],
    ['01012345678', '010-1234-5678'],
    ['설치 점검', '설치 점검 (필수)'],
    ['', ''],
  ] as const)
    assert.equal(PageCheck.same(text, now), true, `${text} ${now}`);
  for (const [text, now] of [
    ['1000', '10000'],
    ['2027-01-08', '2027-01-0'],
    ['설치 점검 방문', '설치 점'],
    ['설치', ''],
    ['', '설치'],
  ] as const)
    assert.equal(PageCheck.same(text, now), false, `${text} ${now}`);
});

test('두 번 본 결과 글이 똑같이 나오면 모델에게 한 번만 묻고 끝낸다. 헛누른 메뉴는 차례에서 빠진다', {
  skip,
}, async () => {
  const book = await learned();
  const out = await run(book, 'ok', goal, [all(ASK)]);
  assert.equal(out.done, true, JSON.stringify(out.log));
  assert.equal(out.told.length, 1);
  assert.deepEqual(out.saved, [RIGHT]);
  assert.equal(out.log.at(-1), '결과 글 확인함: 외근을 저장했습니다');
  const [r] = book.list;
  assert.deepEqual(r?.steps.map(FlightSheet.word), [
    '"근무" 누르기',
    '"외근 신청" 누르기',
    '"날짜"에 글 쓰기',
    '"종류"에서 "전시회" 고르기',
    '"사유"에 글 쓰기',
    '"저장" 누르기',
  ]);
  assert.equal(r?.full, undefined, '뺀 차례로 해냈으니 굳힌다');
  assert.deepEqual([r?.proof?.lines, r?.proof?.n], [['외근을 저장했습니다'], 3]);
  assert.doesNotMatch(JSON.stringify(book.list), /설치 점검|신제품/, '쓴 글은 남기지 않는다');
});

test('조금이라도 다르게 끝나면 앱이 끝내지 않고 모델이 본다', { skip }, async () => {
  const book = await learned();
  const list = JSON.stringify(book.list);
  for (const [trap, why] of [
    ['fail', /결과 글이 나오지 않음/],
    ['old', /결과 글이 나오지 않음/],
    ['warn', /처음 보는 글이 있음/],
    ['flash', /결과 글 뒤에 다른 글이 나옴/],
  ] as const) {
    const fresh = new RoutineBook({ list: JSON.parse(list), put: () => {} } as never);
    const out = await run(fresh, trap, goal, [all(ASK), { ...END, done: false, stuck: '안 됨' }]);
    assert.equal(out.told.length, 2, trap);
    assert.match(out.log.join('\n'), why, trap);
    assert.doesNotMatch(out.log.join('\n'), /결과 글 확인함|반려|되돌렸/, trap);
  }
});

test('남은 일이 있거나 읽어서 답할 일이면 앱이 끝내지 않는다', { skip }, async () => {
  const book = await learned();
  const more = await run(book, 'ok', goal, [all(ASK, { rest: '연장 근무도 저장' }), END]);
  assert.equal(more.told.length, 2);
  const read = await run(book, 'ok', `${goal}. 남은 날도 알려줘`, [all(ASK), END]);
  assert.equal(read.told.length, 2);
});

test('쓴 값이 지워지거나 잘리면 저장을 누르기 전에 모델에게 고치게 한다. 사람에게 묻지 않는다', {
  skip,
}, async () => {
  const reset = await run(newBook(), 'reset', goal, [
    all(ASK),
    all([fill('날짜', '2027-01-08'), press('저장')]),
    END,
  ]);
  assert.deepEqual(reset.saved, [RIGHT]);
  assert.match(reset.told[1] ?? '', /"날짜"에 "2027-01-08"을\(를\) 썼는데 지금은 ""/);
  assert.doesNotMatch(reset.log.join('\n'), /2027-01-08/, '기록에는 쓴 값이 없다');

  const cut = await run(newBook(), 'cut', goal, [all(ASK), all([press('저장')]), END]);
  assert.match(cut.told[1] ?? '', /"사유"에 "설치 점검 방문"을\(를\) 썼는데 지금은 "설치 점"/);
  assert.equal(cut.saved.length, 1, '알고도 누르면 누른다');
});

test('고를 것을 빠뜨리면 처음 하는 일에서도 저장 전에 알린다', { skip }, async () => {
  const missed = ASK.filter((a) => !('choose' in a));
  const fixed = [all(missed), all([pick('고객 방문'), press('저장')]), END];
  const first = await run(newBook(), 'ok', goal, fixed);
  assert.match(
    first.told[1] ?? '',
    /할 일에 "고객 방문"이\(가\) 있는데 "종류"은\(는\) 고르지 않아 지금 "교육"/,
  );
  assert.deepEqual(first.saved, [RIGHT]);

  // 할 일에 그대로 적혀 있지 않아도 전에 골랐던 칸이면 알린다
  const book = await learned();
  const vague = '2027년 1월 8일 손님 만나러 가는 외근을 저장해줘';
  const second = await run(book, 'ok', vague, fixed);
  assert.match(second.told[1] ?? '', /전에는 "종류"도 골랐는데 이번에는 고르지 않았습니다/);
  assert.deepEqual(second.saved, [RIGHT]);

  // 처음 값이 이번 할 일의 값이면 고른 것과 같다
  const same = steps('2027-01-08', '', '안전 교육').filter((a) => !('choose' in a));
  const third = await run(book, 'ok', '1월 8일 교육 외근을 저장해줘', [all(same)]);
  assert.equal(third.told.length, 1, JSON.stringify(third.log));
  assert.equal(book.list[0]?.steps.length, 6, '빠뜨린 차례로 바꾸지 않는다');
});

test('한 번에 둘을 시키면 둘째 저장에서도 빠뜨린 고르기를 알린다', { skip }, async () => {
  const both = '1월 8일 교육 외근(안전 교육)과 1월 11일 고객 방문 외근(설치 점검)을 저장해줘';
  const first = steps('2027-01-08', '교육', '안전 교육');
  // 화면이 그대로 남는 곳: 첫 일에서 고른 "교육"이 둘째 일에도 골라져 있다
  const second = [fill('날짜', '2027-01-11'), fill('사유', '설치 점검'), press('저장')];
  const out = await run(newBook(), 'stay', both, [
    all([...first, ...second]),
    all([pick('고객 방문'), press('저장')]),
    END,
  ]);
  assert.match(out.told[1] ?? '', /할 일에 "고객 방문"이\(가\) 있는데/);
  assert.deepEqual(out.saved, [
    ['2027-01-08', '교육', '안전 교육'],
    ['2027-01-11', '고객 방문', '설치 점검'],
  ]);
});

test('저장하고 사라진 단추를 찾으면 아까 무엇을 눌러 나왔는지 알려 준다', { skip }, async () => {
  const again = steps('2027-01-11', '전시회', '신제품 보기').slice(1);
  const out = await run(newBook(), 'gone', goal, [
    all([...ASK, ...again]),
    all([press('근무'), ...again]),
    END,
  ]);
  assert.match(out.told[1] ?? '', /아까 "외근 신청"은\(는\) "근무"을\(를\) 누르니 나왔습니다/);
  assert.equal(out.saved.length, 2);
});

test('목록을 누르고 고를 것을 누르라고 적어도 고르기로 한다', { skip }, async () => {
  const list = ASK.flatMap((a) => ('choose' in a ? [press('종류'), press('고객 방문')] : [a]));
  const out = await run(newBook(), 'ok', goal, [all(list), END]);
  assert.deepEqual(out.saved, [RIGHT]);
  assert.match(out.log[0] ?? '', /"종류"에서 "고객 방문" 고름/);
});

test('저장한 뒤 비워진 칸은 다음 저장에서 틀린 값으로 보지 않는다', { skip }, async () => {
  const two = [...ASK, fill('날짜', '2027-01-11'), press('저장')];
  const out = await run(newBook(), 'stay', goal, [all(two), END]);
  assert.equal(out.told.length, 2, JSON.stringify(out.log));
  assert.deepEqual(out.saved, [RIGHT, ['2027-01-11', '고객 방문', '']]);
});

test('헛누른 것을 뺀 차례가 막히면 빼기 전으로 되돌리고 다시 빼지 않는다', { skip }, async () => {
  const book = newBook();
  await run(book, 'ok', '처음', [all([press('결재'), press('문서함'), ...ASK]), END]);
  assert.equal(book.list[0]?.steps.length, 6);
  await run(book, 'moved', goal, [
    all(ASK),
    all([press('외근 등록'), ...ASK.slice(way.length)]),
    END,
  ]);
  assert.equal(book.list[0]?.steps.length, 8);
  assert.equal(book.list[0]?.tight, true);
  assert.equal(book.list[0]?.full, undefined);
});
