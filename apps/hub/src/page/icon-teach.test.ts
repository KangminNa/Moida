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
import type { Eyes } from '../desktop/desk-eyes';
import { DesktopHand } from '../desktop/desktop-hand';
import { FlightSheet } from '../desktop/flight-sheet';
import { type ConfirmDetail, HandError, type VerbContext } from '../hands';
import { LabelBook } from '../label-book';
import { MapBook } from '../map-book';
import { NoteBook } from '../note-book';
import { RoutineBook } from '../routine-book';
import { ChromeLink } from './chrome-link';
import { clearHome } from './clear-home';
import { IconTeach } from './icon-teach';
import { PageWay } from './page-way';

// 알려 준 아이콘 이름과 정답지 (docs/허브.md 8n-2장): 이름이 없는 아이콘만 있는 연습용 메신저를 실제 Chromium으로 연다.
// 브라우저가 없는 곳에서는 건너뛴다

const exe = process.env.MOIDA_HUB_BROWSER ?? '/opt/pw-browsers/chromium';
const skip = existsSync(exe) ? false : '브라우저가 없어요';
const HOST = 'erp.example';

const ICONS = [
  'M3 11 12 3l9 8v10H3z',
  'M4 5h16v14H4zM4 9h16',
  'M4 4h16v12H9l-5 4z',
  'M4 6h16v12H4zM4 7l8 6 8-6',
  'M6 7h12M9 7V4h6v3M7 7l1 13h8l1-13',
];
/** 위쪽 줄은 이름이 없는 아이콘뿐이다. 셋째가 메신저, 다섯째가 휴지통 */
const erp = (version: number) => `<!doctype html><meta charset="utf-8"><title>업무</title>
  <style>.top{display:flex;gap:6px}.ic{width:32px;height:32px;cursor:pointer}</style>
  <div class="top" id="gnb">${ICONS.map(
    (d, i) =>
      `<a class="ic ${version > 1 ? `v${version} ` : ''}m${i} ${i === 0 ? 'on' : ''}" onclick="go(${i})"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#333" stroke-width="2"><path d="${d}"/></svg></a>`,
  ).join('')}</div>
  <main id="main"><p>오늘의 할 일</p></main>
  <script>
  const log = [];
  function go(i) {
    log.push(i);
    if (i !== 2) { main.innerHTML = '<p>화면 ' + i + '</p>'; return; }
    main.innerHTML = '<label>이름 검색 <input id="q"></label><ul id="list"></ul>';
    q.oninput = () => { list.innerHTML = ['김민준', '이서연'].filter((x) => x.includes(q.value)).map((x) => '<li style="cursor:pointer" onclick="room(this.textContent)">' + x + '</li>').join(''); };
  }
  function room(who) {
    main.innerHTML = '<h2>' + who + '</h2><div id="talk"></div><div id="box" contenteditable="true" role="textbox" aria-label="메시지 입력" style="border:1px solid;min-height:24px"></div><button onclick="put()">전송</button>';
  }
  function put() { const p = document.createElement('p'); p.textContent = box.textContent; talk.append(p); box.textContent = ''; }
  </script>`;

let server: Server;
let chrome: ChildProcess;
let base = '';
let address = '';
let version = 1;
const home = mkdtempSync(join(tmpdir(), 'icon-teach-'));

before(async () => {
  if (skip) return;
  server = createServer((_, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(erp(version));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://${HOST}:${(server.address() as AddressInfo).port}/`;
  const profile = join(home, 'profile');
  const flags = ['--headless=new', '--no-sandbox', '--no-first-run', '--no-proxy-server'];
  chrome = spawn(
    exe,
    [
      ...flags,
      `--host-resolver-rules=MAP ${HOST} 127.0.0.1`,
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      'about:blank',
    ],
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
  // 바로 끄면 딸린 프로세스가 폴더에 더 쓴다. 스스로 닫게 하고 3초 뒤에도 있으면 끈다
  chrome.kill();
  const late = setTimeout(() => chrome.kill('SIGKILL'), 3000);
  await gone;
  clearTimeout(late);
  server.close();
  await clearHome(home);
});

type Reply = object | ((text: string) => object);

class Screen implements DeskClient {
  async call(op: string): Promise<unknown> {
    const w = { window: 'w1', app: 'chrome', title: '업무 - Google Chrome' };
    if (op === 'windows') return { windows: [{ ...w, front: true }] };
    if (op === 'front') return w;
    if (op === 'focus') return { front: true };
    if (op === 'url') return { url: base };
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

const books = (name: string) => ({
  labels: new LabelBook(new BookFile(join(home, `${name}-labels.json`), 'labels')),
  routines: new RoutineBook(new BookFile(join(home, `${name}-routines.json`), 'routines')),
  maps: new MapBook(
    new BookFile(join(home, `${name}-maps.json`), 'places'),
    new BookFile(join(home, `${name}-map-icons.json`), 'icons'),
  ),
});

/** 연습용 메신저를 열고 정한 답을 내는 모델로 다룬다 */
async function setup(
  book: ReturnType<typeof books>,
  page: Reply[],
  { guess, say = true }: { guess?: (content: string) => object; say?: boolean } = {},
) {
  const { port } = new URL(address);
  const made = await fetch(`http://127.0.0.1:${port}/json/new?${encodeURI(base)}`, {
    method: 'PUT',
  });
  const { id } = (await made.json()) as { id: string };
  await sleep(400);
  const told: string[] = [];
  const asked: string[] = [];
  const details: (ConfirmDetail | undefined)[] = [];
  const eyes: Eyes = {
    ready: true,
    models: ['fast'],
    open: () => ({
      look: async () => JSON.stringify({ do: [], stuck: '화면으로도 못 했어요' }),
      close: () => {},
    }),
  };
  const hand = new DesktopHand(
    new Screen(),
    (ms) => sleep(Math.min(ms, 600)),
    () => {},
    eyes,
    () => 'https://moida.example',
  );
  const link = new ChromeLink(join(home, `${id}.json`), { address: async () => address }, () => {});
  await link.set(true);
  const talk = {
    ask: async (text: string) => {
      told.push(text);
      const a = page.shift() ?? { do: [], stuck: '답이 없어요' };
      return JSON.stringify(typeof a === 'function' ? a(text) : a);
    },
    close: () => {},
  };
  const icons = new IconTeach(link);
  icons.use(book.labels);
  const way = new PageWay(link, { model: 'words', open: () => talk });
  way.labels = (url) => icons.labels(url);
  way.guessed = (label) => icons.guessed(label);
  way.maps = book.maps;
  if (guess)
    way.eyes = {
      model: 'fast',
      open: () => ({
        ask: async (content) => JSON.stringify(guess(JSON.stringify(content))),
        close: () => {},
      }),
    };
  hand.whole.direct(way, null, icons);
  const empty = <T>(key: string) => new BookFile<T>(join(home, `${id}-${key}.json`), key);
  hand.whole.notes.use(new NoteBook(empty('notes'), empty('features'), book.routines));
  const ctx: VerbContext = {
    ...{ scriptId: 's', chat: 'chat-1', signal: new AbortController().signal },
    ...{ allows: () => true, site: () => true },
    ask: async (what, detail) => {
      asked.push(what);
      details.push(detail);
      return say;
    },
  };
  const verb = async (name: string, args: Readonly<Record<string, unknown>>) => {
    const one = hand.verbs[name];
    assert.ok(one);
    return (await one.run(args, ctx)) as Record<string, unknown>;
  };
  const close = async () => {
    link.close();
    await fetch(`http://127.0.0.1:${port}/json/close/${id}`);
  };
  return { verb, close, told, asked, details, icons, notes: hand.whole.notes, ctx };
}

const n = (text: string, name: string): number => {
  const found = text.match(new RegExp(`\\[(\\d+)\\][^"\\[]*"${name}`));
  assert.ok(found, `${name}이(가) 없어요:\n${text}`);
  return Number(found[1]);
};
const DONE = { say: '확인', do: [], done: true };
const GOAL = '메신저에서 김민준에게 "3시에 봬요"를 보내줘';

interface Look {
  readonly icons: readonly { readonly icon: number; readonly taught?: string }[];
}

test('아이콘만 작게 찍어 보이고, 고른 것을 이름으로 저장한다', { skip }, async () => {
  const book = books('teach');
  const { verb, close, icons } = await setup(book, []);
  try {
    const look = (await verb('site.teach', { site: base, step: 'look' })) as unknown as Look;
    assert.equal(look.icons.length, 5);
    const photos = icons.taken('s');
    assert.equal(photos.length, 5);
    for (const { photo } of photos) {
      assert.equal(Buffer.from(photo, 'base64').readUInt16BE(0), 0xffd8);
      assert.ok(photo.length < 12_000, `${photo.length}`);
    }
    assert.deepEqual(icons.taken('s'), [], '한 번 읽으면 비운다');
    assert.doesNotMatch(JSON.stringify(look), /photo|\/9j\//, '결과(서버의 기록)에는 사진이 없다');

    const [, , third] = look.icons;
    for (const name of ['', '메"신저', 'x'.repeat(31)])
      await assert.rejects(
        verb('site.teach', { site: HOST, step: 'save', icon: third?.icon, name }),
        HandError,
      );
    await assert.rejects(
      verb('site.teach', { site: HOST, step: 'save', icon: 999, name: '메신저' }),
      HandError,
    );
    await verb('site.teach', { site: HOST, step: 'save', icon: third?.icon, name: '메신저' });
    const [saved] = book.labels.list;
    assert.equal(book.labels.list.length, 1);
    assert.deepEqual([saved?.site, saved?.name, saved?.chatId], [HOST, '메신저', 'chat-1']);
    const again = (await verb('site.teach', { site: HOST, step: 'look' })) as unknown as Look;
    assert.deepEqual(
      again.icons.map((x) => x.taught ?? ''),
      ['', '', '', '', '메신저'],
      '이름을 아는 것은 뒤로',
    );
  } finally {
    await close();
  }
});

test('알려 준 이름으로 누르고 묻지 않는다. 사이트가 조금 바뀌어도 찾는다', { skip }, async () => {
  const book = books('teach');
  assert.equal(book.labels.list.length, 1);
  for (const at of [1, 2]) {
    version = at;
    const { verb, close, told, asked } = await setup(book, [
      (t) => ({ say: '열기', do: [{ press: n(t, '메신저 \\(알려 준 이름\\)') }] }),
      DONE,
    ]);
    try {
      const out = await verb('do', { goal: '메신저를 열어줘' });
      assert.equal(out.done, true, JSON.stringify(out));
      assert.match(told[1] ?? '', /이름 검색/);
      assert.deepEqual(asked, []);
    } finally {
      await close();
    }
  }
  version = 1;
});

test('이름 없는 아이콘은 묻고, 지우기라고 알려 준 아이콘도 묻는다', { skip }, async () => {
  const book = books('risky');
  const first = await setup(book, [{ say: '열기', do: [{ press: 1 }] }, DONE]);
  try {
    await first.verb('do', { goal: '첫 화면으로 가줘' });
    assert.equal(first.asked.length, 1);
    const look = (await first.verb('site.teach', { site: HOST, step: 'look' })) as unknown as Look;
    const icon = look.icons.at(-1)?.icon;
    await first.verb('site.teach', { site: HOST, step: 'save', icon, name: '삭제' });
  } finally {
    await first.close();
  }
  const next = await setup(book, [(t) => ({ say: '지우기', do: [{ press: n(t, '삭제') }] }), DONE]);
  try {
    await next.verb('do', { goal: '삭제 화면을 열어줘' });
    assert.equal(next.asked.length, 1);
    assert.match(next.asked[0] ?? '', /삭제/);
  } finally {
    await next.close();
  }
});

test('보내기를 해내면 정답지로 남기고 다음에 보여 준다. 이름과 글은 남지 않는다', {
  skip,
}, async () => {
  const book = books('teach');
  const steps = (): Reply[] => [
    (t) => ({ say: '열기', do: [{ press: n(t, '메신저') }] }),
    (t) => ({ say: '찾기', do: [{ fill: [{ n: n(t, '이름 검색'), text: '김민준' }] }] }),
    (t) => ({ say: '대화 열기', do: [{ press: n(t, '김민준') }] }),
    (t) => ({
      say: '보내기',
      do: [{ fill: [{ n: n(t, '메시지 입력'), text: '3시에 봬요' }] }, { press: n(t, '전송') }],
    }),
    DONE,
  ];
  const first = await setup(book, steps());
  try {
    const out = await first.verb('do', { goal: GOAL });
    assert.equal(out.done, true, JSON.stringify(out));
    assert.doesNotMatch(first.told[0] ?? '', /정답지/);
    assert.equal(first.asked.length, 1, '보내기만 묻는다');
  } finally {
    await first.close();
  }
  const [saved] = book.routines.list;
  assert.ok(saved, '배우지 않았어요');
  assert.equal(saved.site, HOST);
  assert.deepEqual(saved.steps.map(FlightSheet.word), [
    '"메신저" 누르기',
    '[받는 사람] 쓰기',
    '[받는 사람] 누르기',
    '[글] 쓰기',
    '보내기 (보내기 단추)',
  ]);
  assert.doesNotMatch(JSON.stringify(book.routines.list), /민준|3시/);

  const second = await setup(book, steps());
  try {
    await second.verb('do', { goal: GOAL });
    assert.match(
      second.told[0] ?? '',
      /정답지 \(메시지 보내기, 전에 해낸 차례\): 1\. "메신저" 누르기/,
    );
    assert.match(
      second.told[0] ?? '',
      /끝까지 한 번에 적으세요.*\[받는 사람\]은 찾아 쓴 데서 끊고/,
    );
    assert.equal(book.routines.list.length, 1);
    assert.equal(book.routines.list[0]?.ok, 1);
  } finally {
    await second.close();
  }
});

/** 셋째 아이콘에만 이름을 붙이는 모델. 사진을 번호와 함께 받았는지도 본다 */
const third = (name: string, sure: boolean) => (content: string) => {
  const ns = [...content.matchAll(/"\[(\d+)\]"/g)].map((m) => Number(m[1]));
  assert.equal(ns.length, 5);
  assert.equal(content.match(/\/9j\//g)?.length, 5, '아이콘마다 사진 하나');
  return { icons: [{ n: ns[2], name, sure, menu: true }] };
};
const blind: Reply = { say: '눌러 봄', do: [{ press: 1 }] };
const open = (t: string) => ({ say: '열기', do: [{ press: n(t, '메신저 \\(짐작') }] });
const named = (name: string): Reply => ({ say: '확인', do: [], done: true, name });

test('이름 없는 아이콘은 누르기 전에 그림을 보고, 뻔한 메뉴면 묻지 않는다. 해낸 일은 이름과 차례로 남는다', {
  skip,
}, async () => {
  const book = books('guess');
  const first = await setup(book, [blind, open, named('메신저 열기')], {
    guess: third('메신저', true),
  });
  try {
    const out = await first.verb('do', { goal: '메신저를 열어줘' });
    assert.equal(out.done, true, JSON.stringify(out));
    assert.deepEqual(first.asked, []);
    assert.doesNotMatch(first.told[0] ?? '', /여기서 전에 해낸 일/);
    assert.match(first.told[2] ?? '', /이름 검색/);
    assert.doesNotMatch(JSON.stringify(out), /\/9j\//, '결과(서버의 기록)에는 사진이 없다');
    const about = await first.notes.about(
      'chrome',
      [{ id: 'w1', app: 'chrome', title: '업무', front: true, hidden: false }],
      first.ctx,
    );
    assert.deepEqual(about?.done, ['메신저 열기'], 'Moda도 해낸 일의 이름을 본다');
  } finally {
    await first.close();
  }
  const [label] = book.labels.list;
  assert.deepEqual(
    [book.labels.list.length, label?.name, label?.chatId, label?.guess],
    [1, '메신저', 'chat-1', { sure: true, menu: true }],
  );
  assert.deepEqual(book.routines.list[0]?.feature, '메신저 열기');

  const next = await setup(book, [open, named('메신저 열기')], {
    guess: () => assert.fail('아는 아이콘만 누르면 그림을 보지 않는다'),
  });
  try {
    assert.equal((await next.verb('do', { goal: '메신저 좀 켜줘' })).done, true);
    assert.match(next.told[0] ?? '', /여기서 전에 해낸 일:\n- 메신저 열기: .*"메신저"/);
    assert.deepEqual(next.asked, []);
  } finally {
    await next.close();
  }
  assert.equal(book.routines.list.length, 1);
});

test('헷갈리는 아이콘은 그 사진과 함께 한 번 묻는다. 맞다고 하면 기억하고, 아니라고 하면 다시 묻지 않고 다른 길을 찾는다', {
  skip,
}, async () => {
  for (const say of [false, true]) {
    const book = books(`unsure-${say}`);
    let at = 0;
    const open = (t: string) => {
      at = n(t, '메신저 \\(짐작');
      return { say: '열기', do: [{ press: at }] };
    };
    const again = () => ({ say: '한 번 더', do: [{ press: at }] });
    const end: Reply = say ? DONE : { say: '못 함', do: [], stuck: '길이 없어요' };
    const { verb, close, told, asked, details } = await setup(
      book,
      say ? [blind, open, end] : [blind, open, again, end],
      {
        ...{ guess: third('메신저', false), say },
      },
    );
    try {
      await verb('do', { goal: '메신저를 열어줘' });
      assert.deepEqual(asked, ['"메신저" 아이콘 누르기']);
      if (!say) assert.match(told[2] ?? '', /"메신저" 아이콘이 아니라고 했습니다/);
      assert.equal(details[0]?.title, '"메신저" 아이콘이 맞나요?');
      assert.equal(Buffer.from(details[0]?.icon ?? '', 'base64').readUInt16BE(0), 0xffd8);
    } finally {
      await close();
    }
    assert.deepEqual(
      book.labels.list.map((l) => l.guess),
      say ? [{ sure: false, menu: true, yes: true }] : [],
    );
  }
});

test('지우기로 알아낸 아이콘은 뻔해 보여도 묻는다', { skip }, async () => {
  const steps = [
    blind,
    (t: string) => ({ say: '지움', do: [{ press: n(t, '휴지통 비우기') }] }),
    DONE,
  ];
  const { verb, close, asked } = await setup(books('danger'), steps, {
    guess: third('휴지통 비우기', true),
  });
  try {
    await verb('do', { goal: '첫 화면을 열어줘' });
    assert.deepEqual(asked, ['"휴지통 비우기" 누르기']);
  } finally {
    await close();
  }
});

/** 지도만 남기고 배운 순서와 아이콘 이름은 비운 책 */
const onlyMap = (name: string, maps: MapBook) => ({ ...books(name), maps });

test('일하면서 본 것은 사이트 지도로 남고, 처음 하는 일도 지도의 이름으로 한 번에 적는다', {
  skip,
}, async () => {
  const book = books('map');
  const find = (t: string) => ({
    ...{ say: '찾기', do: [{ fill: [{ n: n(t, '이름 검색'), text: '서연' }] }] },
  });
  const first = await setup(book, [blind, open, find, named('사람 찾기')], {
    guess: third('메신저', true),
  });
  try {
    const out = await first.verb('do', { goal: '메신저에서 서연을 찾아줘' });
    assert.equal(out.done, true, JSON.stringify(out));
    assert.doesNotMatch(first.told[0] ?? '', /지도/);
  } finally {
    await first.close();
  }
  assert.deepEqual(
    book.maps.of(HOST).map(({ path, opens }) => ({ path, opens })),
    [{ path: ['메신저'], opens: [{ kind: 'field', name: '이름 검색' }] }],
    '찾아 나온 사람은 남기지 않는다',
  );

  const next = await setup(
    onlyMap('map-next', book.maps),
    [
      {
        say: '지도에 있음: 메신저에서 찾기',
        do: [{ press: '메신저' }, { fill: [{ n: '이름 검색', text: '민준' }] }],
      },
      DONE,
    ],
    { guess: () => assert.fail('지도에 있는 아이콘은 그림을 다시 보지 않는다') },
  );
  try {
    const out = await next.verb('do', { goal: '민준이 있는지 봐줘' });
    assert.equal(out.done, true, JSON.stringify(out));
    assert.match(next.told[0] ?? '', /지도 \(.*\n- "메신저" → 칸 "이름 검색"/);
    assert.match(next.told[1] ?? '', /김민준/);
    assert.deepEqual(next.asked, []);
    assert.doesNotMatch(JSON.stringify(out), /지도에 있음/, '사람에게 보이는 말에는 없다');
  } finally {
    await next.close();
  }
});

test('지도에 있는데 없어진 이름은 지우고, 사람이 아니라고 한 아이콘은 지도에도 남기지 않는다', {
  skip,
}, async () => {
  const book = books('map-lost');
  book.maps.saw(HOST, [
    { path: ['게시판'], opens: [{ kind: 'press', name: '글쓰기' }] },
    { path: ['메신저'], opens: [{ kind: 'field', name: '이름 검색' }] },
  ]);
  const stop: Reply = { say: '못 함', do: [], stuck: '길이 없어요' };
  const steps: Reply[] = [{ say: '열기', do: [{ press: '게시판' }] }, blind, open, stop];
  const { verb, close, asked } = await setup(book, steps, {
    ...{ guess: third('메신저', false), say: false },
  });
  try {
    await verb('do', { goal: '게시판을 열어줘' });
    assert.deepEqual(asked, ['"메신저" 아이콘 누르기']);
  } finally {
    await close();
  }
  assert.deepEqual(
    book.maps.of(HOST).filter((p) => p.path[0] === '게시판'),
    [],
  );
  assert.deepEqual(book.maps.icons(HOST), []);
});

test('보내는 일에서는 지도를 그리지 않는다', { skip }, async () => {
  const book = onlyMap('map-send', books('map-send').maps);
  const { verb, close } = await setup(
    book,
    [
      blind,
      open,
      (t) => ({ say: '찾기', do: [{ fill: [{ n: n(t, '이름 검색'), text: '김민준' }] }] }),
      (t) => ({ say: '대화 열기', do: [{ press: n(t, '김민준') }] }),
      (t) => ({
        say: '보내기',
        do: [{ fill: [{ n: n(t, '메시지 입력'), text: '3시에 봬요' }] }, { press: n(t, '전송') }],
      }),
      DONE,
    ],
    { guess: third('메신저', true) },
  );
  try {
    assert.equal((await verb('do', { goal: GOAL })).done, true);
  } finally {
    await close();
  }
  assert.deepEqual(book.maps.list, []);
  assert.deepEqual(
    book.maps.icons(HOST).map((l) => l.name),
    ['메신저'],
  );
});
