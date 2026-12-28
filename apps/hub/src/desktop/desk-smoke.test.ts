import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import type { VerbContext } from '../hands';
import { DeskProcess } from './desk-client';
import { DesktopHand } from './desktop-hand';

// 진짜 창 시험 (H4d): 빌드한 손가락으로 메모장(Windows) · 텍스트 편집기(macOS)를 열고 읽고 치고 찍는다.
// 화면 전체 · 데스크톱 · 앱 목록(H4e), 브라우저(Edge · Safari)의 탭 읽기 · 고르기(V3a)도 본다.
// 화면이 있는 컴퓨터에서만 돈다: MOIDA_DESK_SMOKE=1 일 때만 (CI의 Windows · macOS 칸, .github/workflows/ci.yml).
// 끝나면 연 앱을 끈다. 내 컴퓨터에서 돌리면 열려 있던 메모장도 꺼지니 CI에서만 쓴다

const ON = process.env.MOIDA_DESK_SMOKE === '1';
const APP = process.platform === 'win32' ? 'notepad' : 'TextEdit';
const BROWSERS: Readonly<Record<string, string | null>> =
  process.platform === 'win32'
    ? {
        msedge: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
        chrome: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      }
    : { Safari: null };
const PAGES = ['https://example.com/', 'https://example.org/'] as const;
const LINE = 'Moida 손가락 시험 123';

function ctx(asked: string[], over: Partial<VerbContext> = {}): VerbContext {
  return {
    signal: new AbortController().signal,
    scriptId: 'smoke',
    site: () => true,
    allows: () => true,
    ask: async (summary) => {
      asked.push(summary);
      return true;
    },
    ...over,
  };
}

function quit(app = APP): void {
  try {
    if (process.platform === 'win32')
      execFileSync('taskkill', ['/IM', `${app}.exe`, '/F'], { stdio: 'ignore' });
    else execFileSync('/usr/bin/pkill', ['-x', app], { stdio: 'ignore' });
  } catch {
    // 이미 꺼졌다
  }
}

test('진짜 창: 열기 · 나무 · 글 · 키 · 찍기', { skip: !ON, timeout: 120_000 }, async (t) => {
  const path = DeskProcess.find();
  assert.ok(path, '손가락 실행 파일이 없어요 (MOIDA_HUB_DESK)');
  const desk = new DeskProcess(path);
  const hand = new DesktopHand(desk);
  const asked: string[] = [];
  // 앞의 시험(desk-seat-smoke)이 친 글자를 사람의 것으로 보지 않게 앞 창 모드로 정해 둔다
  const c = ctx(asked, { background: 'off' });
  const run = (verb: string, args: Record<string, unknown> = {}) => {
    const v = hand.verbs[verb];
    assert.ok(v, verb);
    return v.run(args, c) as Promise<Record<string, unknown>>;
  };
  t.after(() => {
    desk.close();
    quit();
  });

  const perm = (await desk.call('perm')) as Record<string, unknown>;
  console.log('perm', JSON.stringify(perm));
  assert.equal(perm.supported, true);
  if (process.platform === 'darwin' && perm.accessibility !== true) {
    t.skip('손쉬운 사용 권한이 없는 컴퓨터예요');
    return;
  }

  const opened = await run('open', { app: APP });
  console.log('open', JSON.stringify(opened));
  assert.equal(String(opened.app).toLowerCase(), APP.toLowerCase());

  // 화면 전체 보기 (H4e): 모든 창 · 데스크톱 · 설치된 앱. 그림은 화면 기록 권한이 있을 때만
  const desks = (await desk.call('desktops')) as { desktops: unknown[] };
  console.log('desktops', JSON.stringify(desks));
  assert.ok(desks.desktops.length >= 1);
  const apps = await run('apps');
  console.log('apps', JSON.stringify(apps).slice(0, 400));
  assert.ok(Array.isArray(apps.apps));
  if (process.platform === 'win32' || perm.screen === true) {
    const screen = await run('screen');
    const windows = screen.windows as { app: string; rect: unknown; here: boolean }[];
    console.log('screen', screen.width, screen.height, JSON.stringify(windows.slice(0, 5)));
    assert.equal(screen.type, 'image/jpeg');
    const mine = windows.find((w) => w.app.toLowerCase() === APP.toLowerCase());
    assert.ok(mine?.rect, '연 앱의 창이 화면 목록에 없어요');
    assert.equal(mine.here, true);
    // 걸린 시간: 화면을 보는 일(V1)은 차례마다 thumb 두 번과 screen 한 번을 쓴다
    const took = async (op: string, args: Record<string, unknown>) => {
      const from = Date.now();
      for (let i = 0; i < 5; i++) await desk.call(op, args);
      return Math.round((Date.now() - from) / 5);
    };
    console.log('took(ms)', {
      thumb: await took('thumb', { monitor: 1 }),
      screen: await took('screen', { monitor: 1, max: 240_000, area: 1_150_000, hide: [] }),
      windows: await took('windows', {}),
      monitors: await took('monitors', {}),
    });
    if (process.platform === 'darwin')
      for (const type of ['png', 'tiff', 'bmp', 'jpg']) {
        const from = Date.now();
        const file = join(tmpdir(), `moida-took.${type}`);
        for (let i = 0; i < 5; i++)
          execFileSync('/usr/sbin/screencapture', ['-x', '-t', type, '-D', '1', file]);
        console.log('screencapture', type, Math.round((Date.now() - from) / 5));
      }
  }

  const first = await run('tree');
  console.log(String(first.tree));
  const where = /- (textbox|document)\b[^\n]*\[ref=(d\d+)\]/.exec(String(first.tree));
  assert.ok(where, '글 칸이 나무에 없어요');

  const typed = await run('type', { ref: where[2], text: LINE });
  console.log('type', JSON.stringify(typed));
  assert.equal(typed.changed, true, '글을 넣었는데 화면이 그대로래요');
  const after = await run('read');
  console.log('read', JSON.stringify(after.text));
  assert.ok(String(after.text).includes(LINE), '친 글이 읽히지 않아요');

  // 대상 없이: 모두 고르고 지금 자리에 친다
  await run('key', { key: process.platform === 'win32' ? 'ctrl+a' : 'cmd+a' });
  await run('type', { text: 'second line' });
  const again = await run('read');
  console.log('read', JSON.stringify(again.text));
  // macOS 앱은 문장의 첫 글자를 스스로 대문자로 고치기도 한다 (자동 고침은 앱의 일)
  assert.ok(String(again.text).toLowerCase().includes('second line'));
  assert.ok(!String(again.text).includes(LINE), '모두 고르기가 듣지 않았어요');

  const shot = await run('shot').catch(
    (e: Error): Record<string, unknown> => ({ error: e.message }),
  );
  if (typeof shot.image === 'string') {
    assert.ok(shot.image.startsWith('/9j/'), 'JPEG이 아니에요');
    console.log('shot', shot.image.length);
    // 사진의 자리로 누르기: 창을 옮긴 뒤에도 그 창의 같은 자리를 누른다
    const list = async () =>
      ((await desk.call('windows', { app: APP })) as { windows: Placed[] }).windows;
    const mine = (await list()).find((w) => w.front) ?? (await list())[0];
    assert.ok(mine?.rect, '창의 자리를 모르겠어요');
    const { x, y, w, h } = mine.rect;
    const box = { x: x + 40, y: y + 40, w: Math.min(w, 700), h: Math.min(h, 500) };
    await desk.call('place', { window: mine.window, ...box });
    await new Promise((r) => setTimeout(r, 1000));
    const small = await run('shot');
    const from = (await list()).find((o) => o.window === mine.window)?.rect;
    assert.ok(from);
    await desk.call('place', { window: mine.window, ...from, x: from.x + 60 });
    await new Promise((r) => setTimeout(r, 1000));
    const at = { x: Math.round(Number(small.width) / 2), y: Math.round(Number(small.height) / 2) };
    const began = Date.now();
    const out = await run('point', { photo: small.photo, ...at, on: 'text' });
    console.log('point', JSON.stringify(out), Date.now() - began, 'ms');
    const cursor = (await desk.call('cursor')) as { x: number; y: number };
    const middle = { x: from.x + 60 + from.w / 2, y: from.y + from.h / 2 };
    console.log('cursor', JSON.stringify({ cursor, middle, from }));
    assert.ok(Math.abs(cursor.x - middle.x) < 25 && Math.abs(cursor.y - middle.y) < 25);
  } else {
    // macOS는 화면 기록 권한이 따로다
    console.log('shot 건너뜀', JSON.stringify(shot));
    assert.equal(process.platform, 'darwin');
  }
  console.log(String((await run('tree')).tree));

  // 메뉴: 맨 위 항목을 누르면 떠 있는 메뉴가 나무 뒤에 붙고, Esc로 닫힌다 (H4d)
  const menu = process.platform === 'win32' ? 'File' : 'Format';
  const pressed = await run('press', { role: 'menuitem', name: menu });
  console.log('press', JSON.stringify(pressed));
  assert.equal(pressed.changed, true, '메뉴를 눌렀는데 화면이 그대로래요');
  const open = String((await run('tree')).tree);
  console.log(open);
  const floating = open.split('(떠 있는 메뉴)')[1] ?? '';
  assert.match(floating, /- menuitem "/, '열린 메뉴의 항목이 보이지 않아요');
  // 열린 메뉴를 접혔다고 적지 않는다 (macOS의 메뉴 항목은 AXExpanded가 늘 false였다)
  assert.doesNotMatch(
    open,
    new RegExp(`menuitem "${menu}"[^\\n]*\\[collapsed\\]`),
    '열린 메뉴가 접혔대요',
  );
  if (process.platform === 'win32') {
    // UIA는 열린 메뉴를 창의 나무 안에도 넣는다: 떠 있는 메뉴 아래에 한 번만 나와야 한다
    assert.equal(open.match(/- menuitem "Exit"/g)?.length, 1, '메뉴가 두 번 나왔어요');
  }
  const closed = await run('key', { key: 'escape' });
  console.log('escape', JSON.stringify(closed));
  assert.equal(closed.changed, true, '메뉴를 닫았는데 화면이 그대로래요');
  // 닫힌 뒤의 Esc는 아무 일도 하지 않는다 (Windows의 메뉴 막대는 Esc 두 번에 풀린다)
  await run('key', { key: 'escape' });
  const idle = await run('key', { key: 'escape' });
  console.log('escape', JSON.stringify(idle));
  assert.equal(idle.changed, false, '아무 일도 없었는데 바뀌었대요');
  assert.deepEqual(asked, []);
});

interface Placed {
  window: string;
  front?: boolean;
  rect?: { x: number; y: number; w: number; h: number };
}

async function tabsOf(t: TestContext, app: string, exe: string | null): Promise<void> {
  const path = DeskProcess.find();
  assert.ok(path, '손가락 실행 파일이 없어요 (MOIDA_HUB_DESK)');
  const desk = new DeskProcess(path);
  const hand = new DesktopHand(desk);
  // 배경 창 모드는 스크립트마다 처음 한 번 정한다: 앞의 시험이 친 키를 사람의 것으로 보지 않게 정해 둔다
  const front = ctx([], { background: 'off' });
  const run = (verb: string, args: Record<string, unknown> = {}, c = front) => {
    const v = hand.verbs[verb];
    assert.ok(v, verb);
    return v.run(args, c) as Promise<Record<string, unknown>>;
  };
  t.after(() => {
    desk.close();
    quit(app);
  });
  const perm = (await desk.call('perm')) as Record<string, unknown>;
  if (process.platform === 'darwin' && perm.accessibility !== true) {
    t.skip('손쉬운 사용 권한이 없는 컴퓨터예요');
    return;
  }
  type Tab = { n: number; title: string; active: boolean };
  const read = async (): Promise<Tab[]> => ((await run('tabs')).tabs as Tab[]) ?? [];

  // CI는 관리자 권한으로 돈다: Chromium은 이때 일반 권한으로 자기를 다시 띄우려다 창을 내지 못한다.
  // 그래서 Windows는 여는 길(launch)을 시험하지 않고 그 옵션을 끈 채로 탭 둘을 직접 띄운다
  if (exe)
    spawn(
      exe,
      [
        '--do-not-de-elevate',
        '--no-first-run',
        '--no-default-browser-check',
        `--user-data-dir=${mkdtempSync(join(tmpdir(), 'moida-tabs-'))}`,
        ...PAGES,
      ],
      { detached: true, stdio: 'ignore' },
    ).unref();
  else await desk.call('launch', { app, url: PAGES[0] });
  let windows: unknown[] = [];
  for (let i = 0; i < 45 && windows.length === 0; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    windows = ((await desk.call('windows', { app })) as { windows: unknown[] }).windows;
  }
  console.log('windows', JSON.stringify(windows));
  if (windows.length === 0) console.log('all', JSON.stringify(await desk.call('windows')));
  await new Promise((r) => setTimeout(r, 5000));
  console.log(
    'open',
    JSON.stringify(await run('open', { app, ...(exe ? {} : { url: PAGES[1] }) })),
  );
  let tabs: Tab[] = [];
  for (let i = 0; i < 15 && tabs.length < 2; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    tabs = await read();
  }
  console.log('tabs', JSON.stringify(tabs));
  if (tabs.length < 2) console.log(String((await run('tree')).tree));
  assert.ok(tabs.length >= 2, '연 탭이 목록에 없어요');
  assert.equal(tabs.filter((x) => x.active).length, 1, '보이는 탭은 하나예요');
  const other = tabs.find((x) => !x.active);
  assert.ok(other);
  console.log('tab', JSON.stringify(await run('tab', { n: other.n, title: other.title })));
  assert.equal((await read()).find((x) => x.active)?.n, other.n, '고른 탭이 보이지 않아요');
  await assert.rejects(run('tab', { n: 1, title: '그런 이름의 탭은 없다' }), /바뀌었어요/);

  // 배경 창 모드: 다른 창을 앞에 두고 고르면 탭만 바뀌고 앞 창은 그대로다
  if (process.platform === 'darwin') {
    t.after(() => quit('TextEdit'));
    // hand로 열면 지금 창이 바뀐다: 손가락으로 바로 띄운다
    await desk.call('launch', { app: 'TextEdit' });
    await new Promise((r) => setTimeout(r, 5000));
  }
  const all = ((await desk.call('windows')) as { windows: { app: string; window: string }[] })
    .windows;
  const mine = all.find((w) => w.app !== app.toLowerCase() && w.app !== app);
  if (!mine) return console.log('quiet: 다른 창이 없어 보지 못했다', JSON.stringify(all));
  // 앞에 둔 창이 탭 막대를 덮으면 배경에서 누르지 않는다(needs_front): 아래쪽으로 치워 둔다
  if (exe)
    await desk
      .call('place', { window: mine.window, x: 500, y: 420, w: 480, h: 280 })
      .catch((e) => console.log('quiet: 앞에 둘 창을 치우지 못했다', String(e)));
  await desk.call('focus', { window: mine.window });
  const before = (await desk.call('front')) as { window?: string } | null;
  if (before?.window !== mine.window)
    return console.log('quiet: 다른 창을 앞에 두지 못했다', JSON.stringify(before));
  const quiet = ctx([], { background: 'on', scriptId: 'smoke-quiet' });
  const back = (await read()).find((x) => !x.active);
  assert.ok(back);
  console.log('quiet', JSON.stringify(await run('tab', { n: back.n, title: back.title }, quiet)));
  assert.equal((await read()).find((x) => x.active)?.n, back.n);
  const now = (await desk.call('front')) as { window?: string } | null;
  assert.equal(now?.window, mine.window, '사람이 쓰던 창이 앞에 있어야 해요');
}

for (const [app, exe] of Object.entries(BROWSERS))
  test(`진짜 브라우저 ${app}: 탭 읽기 · 고르기 (V3a)`, { skip: !ON, timeout: 120_000 }, (t) =>
    tabsOf(t, app, exe),
  );
