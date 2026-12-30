import assert from 'node:assert/strict';
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { type AddressInfo, createServer as listenTcp, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { type TestContext, test } from 'node:test';
import { HandError, type VerbContext } from '../hands';
import type { DeskMark } from './desk-aim';
import { type DeskClient, DeskProcess } from './desk-client';
import type { Eyes } from './desk-eyes';
import type { DeskWindowFull } from './desk-overview';
import { DeskWays } from './desk-ways';
import { DesktopHand } from './desktop-hand';

// Moda 자리 (docs/허브.md 5i-2장)를 실제 창에서: 사람 흉내(desk/person)가 자기 창에 쉬지 않고 a를 치는 동안
// Moda가 다른 창을 옮겨 놓고 누르고 쓰고 돌려놓는다. 앞 창이 바뀌거나 마우스가 움직이거나 글자가 하나라도 빠지면 실패.
// 화면을 보며 하기(do, 5i-3장)도 같은 자리에서: 모델은 정한 자리를 답하고, 사진 · 누르기 · 치기는 실제로 한다.
// 뒤에서 되지 않는 앱(WPF)을 두 번 시키면 묻지 않고 둘 다 끝내고 두 번째는 처음부터 앞에서 하는지도 본다 (5i-4장, Windows).
// MOIDA_DESK_SMOKE=1 일 때만 돈다 (CI의 Windows · macOS, .github/workflows/ci.yml)
// MOIDA_HUB_SHELL=<앱 껍데기 실행 파일>이면 진짜 O.D 창 · 누를 곳 표시가 다녀도 글자와 앞 창이 그대로인지 본다

const ON = process.env.MOIDA_DESK_SMOKE === '1';
const SHELL = process.env.MOIDA_HUB_SHELL ?? '';
const WIN = process.platform === 'win32';
const EXE = WIN ? '.exe' : '';
const TARGET = 'moidatarget';
const CHROME = WIN
  ? { app: 'chrome', exe: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' }
  : {
      app: 'Google Chrome',
      exe: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    };
const PAGE = `<!doctype html><meta charset="utf-8"><title>M c=0 t=</title>
<style>button,textarea{display:block;width:100%;height:40vh;font-size:30px;box-sizing:border-box}</style>
<button aria-label="BTN">BTN</button><textarea aria-label="TXT"></textarea><script>
let c=0;const t=document.querySelector('textarea');
const show=()=>{document.title='M c='+c+' t='+t.value.replace(/\\s/g,'')};
document.querySelector('button').onclick=()=>{c++;show()};t.oninput=show;</script>`;

interface Seen {
  readonly front: boolean;
  readonly flips: number;
  readonly moves: number;
  readonly sent: number;
  readonly kept: number;
  readonly extra: number;
}

type Spot = readonly [number, number];
type Step = { readonly click: Spot } | { readonly type: string };

/** JPEG의 가로 · 세로 */
function sized(image: string): Spot {
  const b = Buffer.from(image.replace(/^data:[^,]*,/, ''), 'base64');
  let i = 2;
  while (i < b.length && ![0xc0, 0xc1, 0xc2].includes(b[i + 1] ?? 0))
    i += 2 + b.readUInt16BE(i + 2);
  return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
}

/** 정한 차례대로 답하는 눈. 자리는 사진에서의 비율로 적고, 받은 사진의 크기를 남긴다 */
function eyes(turns: readonly (readonly Step[])[], seen: Spot[]): Eyes {
  const left = [...turns];
  return {
    ready: true,
    models: ['fast'],
    open: () => ({
      look: async (_text, _scenes, now) => {
        const [w, h] = sized(now);
        seen.push([w, h]);
        const turn = left.shift();
        if (!turn) return JSON.stringify({ say: '', do: [], done: true, stuck: null });
        const steps = turn.map((s) =>
          'click' in s ? { click: [Math.round(s.click[0] * w), Math.round(s.click[1] * h)] } : s,
        );
        return JSON.stringify({ say: '', do: steps });
      },
      close: () => {},
    }),
  };
}

const nap = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 사람 흉내를 컴파일한다. 앱 이름으로 가르게 일할 창은 다른 이름의 사본으로 띄운다 */
function build(): { person: string; target: string } {
  const dir = mkdtempSync(join(tmpdir(), 'moida-person-'));
  const from = join(__dirname, '../../desk/person');
  const person = join(dir, `person${EXE}`);
  if (WIN)
    execFileSync('C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe', [
      '/nologo',
      '/codepage:65001',
      '/platform:x64',
      `/out:${person}`,
      '/r:System.Windows.Forms.dll',
      '/r:System.Drawing.dll',
      join(from, 'person.cs'),
    ]);
  else execFileSync('/usr/bin/swiftc', ['-O', '-o', person, join(from, 'person.swift')]);
  const target = join(dir, `${TARGET}${EXE}`);
  copyFileSync(person, target);
  return { person, target };
}

/** 표준 입력으로 말하고 한 줄씩 답을 받는다 */
function listen(child: ChildProcess) {
  const waits: ((line: string) => void)[] = [];
  assert.ok(child.stdout && child.stdin);
  const { stdin } = child;
  createInterface({ input: child.stdout }).on('line', (line) => waits.shift()?.(line));
  const next = () => new Promise<string>((r) => waits.push(r));
  return {
    next,
    say: (line: string) => {
      const answer = next();
      stdin.write(`${line}\n`);
      return answer;
    },
  };
}

test('Moda 자리: 사람이 치는 동안 다른 창에서 일해도 글자 · 앞 창 · 마우스가 그대로', {
  skip: !ON,
  timeout: 240_000,
}, async (t: TestContext) => {
  const path = DeskProcess.find();
  assert.ok(path, '손가락 실행 파일이 없어요 (MOIDA_HUB_DESK)');
  const desk = new DeskProcess(path);
  const running: ChildProcess[] = [];
  const site = createServer((_req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(PAGE);
  });
  t.after(() => {
    desk.close();
    site.closeAllConnections();
    site.close();
    for (const child of running) child.kill('SIGKILL');
  });
  const perm = (await desk.call('perm')) as Record<string, unknown>;
  if (!WIN && perm.accessibility !== true) {
    t.skip('손쉬운 사용 권한이 없는 컴퓨터예요');
    return;
  }
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(site.address() as AddressInfo).port}/`;
  const built = build();
  const child = spawn(built.person, ['user'], { stdio: ['pipe', 'pipe', 'inherit'] });
  running.push(child);
  const user = listen(child);
  await user.next();

  const chrome = [
    `--user-data-dir=${mkdtempSync(join(tmpdir(), 'moida-seat-'))}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-sync',
    '--window-position=330,40',
    '--window-size=600,560',
    ...(WIN ? ['--do-not-de-elevate'] : ['--use-mock-keychain']),
    url,
  ];
  const works = [
    // 다섯 줄: BTN · SEL · ASK · TXT · LOG. Windows에서는 묻는 창의 YES까지
    {
      app: TARGET,
      exe: built.target,
      args: ['target'],
      turns: [
        [{ click: [0.5, 0.15] }],
        [{ click: [0.5, 0.72] }, { type: 'do' }],
        ...(WIN ? [[{ click: [0.5, 0.53] }], [{ click: [0.51, 0.54] }]] : []),
      ] as Step[][],
    },
    {
      ...CHROME,
      args: chrome,
      turns: [[{ click: [0.5, 0.35] }], [{ click: [0.5, 0.66] }, { type: 'do' }]] as Step[][],
    },
  ];
  for (const { app, exe, args, turns } of works) {
    const work = spawn(exe, args, { stdio: 'ignore' });
    running.push(work);
    const look = async () =>
      ((await desk.call('windows', { app })) as { windows: DeskWindowFull[] }).windows.find((w) =>
        w.title.startsWith('M c='),
      );
    let before: DeskWindowFull | undefined;
    for (let i = 0; i < 80 && !before; i++) {
      await nap(250);
      before = await look();
    }
    if (!before) console.log('all', JSON.stringify(await desk.call('windows')));
    assert.ok(before?.rect, `${app}의 창이 뜨지 않았어요`);
    await nap(2000);

    const photos: Spot[] = [];
    const seeing = eyes(turns, photos);
    const marks: DeskMark[] = [];
    const mark = (m: DeskMark) => void (m && marks.push(m));
    const hand = new DesktopHand(desk, undefined, mark, seeing, undefined, () => 'right');
    const seats: unknown[] = [];
    hand.seat.moved = (at) => seats.push(at);
    const asked: string[] = [];
    const ctx: VerbContext = {
      signal: new AbortController().signal,
      scriptId: `seat-${app}`,
      background: 'on',
      site: () => true,
      allows: () => true,
      ask: async (what) => {
        asked.push(what);
        return true;
      },
    };
    const run = async (verb: string, at: Record<string, unknown>) => {
      const v = hand.verbs[verb];
      assert.ok(v, verb);
      // 브라우저는 접근성 나무를 처음 읽을 때 만든다: 아직 없으면 다시
      for (let i = 0; ; i++)
        try {
          return await v.run(at, ctx);
        } catch (e) {
          if (!(e instanceof HandError) || e.code !== 'not_found' || i >= 10) throw e;
          await nap(500);
        }
    };

    assert.equal(await user.say('start'), 'on');
    let failed: unknown = null;
    let there: DeskWindowFull | undefined;
    let did: unknown;
    try {
      await run('open', { app });
      there = await look();
      await run('press', { role: 'button', name: 'BTN' });
      await run('type', { role: 'textbox', name: 'TXT', text: 'hi가\nyo' });
      if (WIN) await run('type', { role: 'textbox', name: 'TXT', text: '끝', submit: true });
      did = await hand.verbs.do?.run({ goal: '누르고 쓰기', app }, ctx);
      await nap(500);
    } catch (e) {
      failed = e;
    }
    const done = await look();
    hand.settle();
    await hand.seat.leaveAll();
    await nap(500);
    const seen = JSON.parse(await user.say('stop')) as Seen;
    const after = await look();
    console.log(
      app,
      JSON.stringify({ before, there, done, after, seen, asked, did, photos, marks, seats }),
    );
    if (failed) throw failed;

    // Chrome은 창 제목 뒤에 앱 이름을 붙이기도 한다
    const title = done?.title.replace(/ - Google Chrome.*$/, '');
    const said = app === TARGET && WIN ? ' d=1' : '';
    assert.equal(title, `M c=2 t=${WIN ? '끝' : 'hi가yo'}do${said}`);
    // Enter 확인(보내기일 수 있어요)은 묻는 것이 맞다
    const front = asked.filter(
      (a) => !/^Enter 누르기|에 쓰고 Enter \(보내기일 수 있어요\)/.test(a),
    );
    assert.deepEqual(front, [], '뒤에서 다 하지 못하고 물었어요');
    assert.ok(there?.rect && there.rect.x > before.rect.x + 50, '오른쪽으로 옮기지 않았어요');
    for (const k of ['x', 'y', 'w', 'h'] as const)
      assert.ok(Math.abs((after?.rect?.[k] ?? 1e6) - before.rect[k]) <= 8, '돌려놓지 않았어요');
    assert.ok(seats[0] && seats.at(-1) === null, 'O.D에게 자리를 알리지 않았어요');
    const at = there.rect;
    assert.ok(marks.length >= 3, '누를 곳을 표시하지 않았어요');
    for (const m of marks)
      assert.ok(m && m.box.x >= at.x - 20 && m.box.x <= at.x + at.w, '표시가 창 밖이에요');
    assert.equal(seen.front, true, '사람 창이 앞에 없었어요');
    assert.deepEqual(
      { flips: seen.flips, moves: seen.moves, extra: seen.extra, lost: seen.sent - seen.kept },
      { flips: 0, moves: 0, extra: 0, lost: 0 },
    );
    work.kill('SIGKILL');
    await nap(700);
  }
});

test('뒤에서 안 되는 앱: 묻지 않고 끝까지 누르고, 다음에는 처음부터 앞에서 한다', {
  skip: !ON || !WIN,
  timeout: 120_000,
}, async (t: TestContext) => {
  const path = DeskProcess.find();
  assert.ok(path);
  const desk = new DeskProcess(path);
  const app = 'moidablind';
  const exe = join(mkdtempSync(join(tmpdir(), 'moida-blind-')), `${app}.exe`);
  const net = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319';
  execFileSync(join(net, 'csc.exe'), [
    '/nologo',
    '/codepage:65001',
    '/platform:x64',
    '/target:winexe',
    `/out:${exe}`,
    ...['PresentationFramework', 'PresentationCore', 'WindowsBase'].map(
      (n) => `/r:${join(net, 'WPF', `${n}.dll`)}`,
    ),
    `/r:${join(net, 'System.Xaml.dll')}`,
    join(__dirname, '../../desk/person/blind.cs'),
  ]);
  const child = spawn(exe, [], { stdio: 'ignore' });
  t.after(() => {
    desk.close();
    child.kill('SIGKILL');
  });
  const look = async () =>
    ((await desk.call('windows', { app })) as { windows: DeskWindowFull[] }).windows[0];
  for (let i = 0; i < 80 && !(await look()); i++) await nap(250);
  await nap(1000);
  assert.ok(await look(), '창이 뜨지 않았어요');

  const ways = new DeskWays(null);
  const once = async (n: number) => {
    const photos: Spot[] = [];
    const seats: unknown[] = [];
    const asked: string[] = [];
    const seeing = eyes([[{ click: [0.5, 0.5] }]], photos);
    const hand = new DesktopHand(
      desk,
      undefined,
      undefined,
      seeing,
      undefined,
      () => 'right',
      ways,
    );
    hand.seat.moved = (at) => seats.push(at);
    const ctx: VerbContext = {
      signal: new AbortController().signal,
      scriptId: `blind-${n}`,
      background: 'on',
      site: () => true,
      allows: () => true,
      ask: async (what) => {
        asked.push(what);
        return false;
      },
    };
    const out = await hand.verbs.do?.run({ goal: '누르기', app }, ctx).catch((e) => String(e));
    await nap(500);
    await hand.seat.leaveAll();
    console.log(app, JSON.stringify({ n, asked, photos, seats, out }));
    assert.deepEqual(asked, []);
    assert.match((await look())?.title ?? '', new RegExp(`^M c=${n}`), '눌리지 않았어요');
    return seats.some((at) => at !== null);
  };
  assert.equal(await once(1), true);
  assert.equal(ways.broken(app), true);
  assert.equal(await once(2), false, '뒤에서 또 해 봤어요');

  // 한 단계씩 (5i-4): 사람이 쓰는 중(3초 전)이고 처음 보는 앱이어도, 누르기 하나가 스스로 창을 가져와 눌린다
  const used: DeskClient = {
    call: async (op, args, signal) => (op === 'idle' ? { idle_s: 3 } : desk.call(op, args, signal)),
    close: () => {},
  };
  const fresh = new DeskWays(null);
  const side = () => 'right' as const;
  const hand = new DesktopHand(used, undefined, undefined, null, undefined, side, fresh);
  const asked: string[] = [];
  const ctx: VerbContext = {
    signal: new AbortController().signal,
    scriptId: 'blind-steps',
    site: () => true,
    allows: () => true,
    ask: async (what) => {
      asked.push(what);
      return true;
    },
  };
  // 앞에 뜨지 않은 새 창으로
  child.kill('SIGKILL');
  for (let i = 0; i < 40 && (await look()); i++) await nap(250);
  const again = spawn(exe, [], { stdio: 'ignore' });
  t.after(() => again.kill('SIGKILL'));
  for (let i = 0; i < 80 && !(await look()); i++) await nap(250);
  await nap(1000);
  await hand.verbs.open?.run({ app }, ctx);
  const out = await hand.verbs.press?.run({ role: 'button', name: 'BTN' }, ctx);
  await nap(500);
  await hand.seat.leaveAll();
  console.log(app, JSON.stringify({ steps: out, asked }));
  assert.deepEqual(asked, []);
  assert.equal(fresh.broken(app), true);
  assert.match((await look())?.title ?? '', /^M c=1/, '한 단계씩은 눌리지 않았어요');
});

test('O.D: 사람이 치는 동안 일하는 창으로 가고 표시가 떠도 글자 · 앞 창 · 마우스가 그대로', {
  skip: !SHELL,
  timeout: 120_000,
}, async (t: TestContext) => {
  // 진짜 껍데기에 core 대신 우리가 적은 줄을 그대로 넘기는 것을 끼운다
  const dir = dirname(SHELL);
  copyFileSync(process.execPath, join(dir, `moida-hub-node${EXE}`));
  mkdirSync(join(dir, 'core/src'), { recursive: true });
  writeFileSync(
    join(dir, 'core/src/main.js'),
    "require('node:net').connect(+process.env.MOIDA_TEST_PORT, '127.0.0.1').on('close', () => process.exit()).pipe(process.stdout);process.stdin.resume();",
  );
  let arrived: (s: Socket) => void = () => {};
  const joined = new Promise<Socket>((r) => {
    arrived = r;
  });
  const line = listenTcp((s) => arrived(s.on('error', () => {})));
  await new Promise<void>((r) => line.listen(0, '127.0.0.1', r));
  const user = spawn(build().person, ['user'], { stdio: ['pipe', 'pipe', 'inherit'] });
  const shell = spawn(SHELL, [], {
    stdio: 'inherit',
    env: {
      ...process.env,
      MOIDA_TEST_PORT: String((line.address() as AddressInfo).port),
      MOIDA_HUB_HOME: mkdtempSync(join(tmpdir(), 'moida-shell-')),
    },
  });
  let core: Socket | undefined;
  t.after(() => {
    shell.kill('SIGKILL');
    user.kill('SIGKILL');
    core?.destroy();
    line.close();
  });
  const person = listen(user);
  await person.next();
  core = await joined;
  const tell = (msg: object) => core?.write(`${JSON.stringify(msg)}\n`);
  /** O.D 얼굴의 자리 (680x980 창의 가운데, buddy.rs) */
  let windows: number[][] = [];
  const od = async (): Promise<Spot | null> => {
    windows = JSON.parse(await person.say(`windows ${shell.pid}`)) as number[][];
    const w = windows.find(([, , w, h]) => w === 680 && h === 980);
    return w ? [(w[0] ?? 0) + 340, (w[1] ?? 0) + 490] : null;
  };
  const settled = async (): Promise<Spot> => {
    let was = await od();
    for (let i = 0; i < 40; i++) {
      await nap(300);
      const now = await od();
      if (now && was && Math.hypot(now[0] - was[0], now[1] - was[1]) < 1) return now;
      was = now;
    }
    throw new Error(`O.D가 멈추지 않았어요: ${was}, 창 ${JSON.stringify(windows)}`);
  };
  const unit = WIN ? 'px' : 'pt';
  const seat = { x: 420, y: 60, w: 480, h: 520, unit };
  tell({ type: 'buddy', mood: 'idle' });
  const rest = await settled();
  /** 일하는 창을 다 덮는 창의 수 (O.D 창 빼고). 테두리가 뜨면 하나 는다 */
  const covers = async (): Promise<number> => {
    await od();
    return windows.filter(
      ([x = 0, y = 0, w = 0, h = 0]) =>
        w !== 680 &&
        x <= seat.x &&
        y <= seat.y &&
        x + w >= seat.x + seat.w &&
        y + h >= seat.y + seat.h,
    ).length;
  };
  const covered = await covers();

  assert.equal(await person.say('start'), 'on');
  tell({ type: 'buddy', mood: 'work' });
  tell({ type: 'run', run: { label: 'BTN 누르기' } });
  // 화면을 쓰지 않는 일에는 테두리가 없다
  await nap(500);
  assert.equal(await covers(), covered, '다루는 창이 없는데 테두리가 떴어요');
  tell({ type: 'workAt', box: seat, behind: true });
  tell({ type: 'seatAt', box: seat });
  const there = await settled();
  const bordered = await covers();
  const beside: Spot[] = [];
  for (const y of [120, 260, 400]) {
    tell({ type: 'mark', box: { x: 480, y, w: 120, h: 40, unit }, label: 'BTN 누르기' });
    beside.push(await settled());
    tell({ type: 'markOff' });
  }
  tell({ type: 'run', run: null });
  tell({ type: 'workAt', box: null, behind: false });
  tell({ type: 'seatAt', box: null });
  tell({ type: 'buddy', mood: 'idle' });
  await nap(3000);
  const back = await settled();
  const cleared = await covers();
  const seen = JSON.parse(await person.say('stop')) as Seen;
  console.log(
    'O.D',
    JSON.stringify({ rest, there, beside, back, seen, covered, bordered, cleared }),
  );

  assert.equal(bordered, covered + 1, '다루는 창의 모니터에 테두리가 없어요');
  assert.equal(cleared, covered, '끝났는데 테두리가 남았어요');
  const inside = ([x, y]: Spot) =>
    x > seat.x && x < seat.x + seat.w && y > seat.y && y < seat.y + seat.h;
  assert.ok(inside(there) && there[0] > 780 && there[1] > 460, '창의 오른쪽 아래로 가지 않았어요');
  for (const [i, [x, y]] of beside.entries())
    assert.ok(
      x > 600 && x < 720 && Math.abs(y - (140 + i * 140)) < 30,
      '단추 옆으로 가지 않았어요',
    );
  assert.ok(Math.hypot(back[0] - rest[0], back[1] - rest[1]) < 5, '쉬는 자리로 돌아가지 않았어요');
  assert.equal(seen.front, true, '사람 창이 앞에 없었어요');
  assert.deepEqual(
    { flips: seen.flips, moves: seen.moves, extra: seen.extra, lost: seen.sent - seen.kept },
    { flips: 0, moves: 0, extra: 0, lost: 0 },
  );
});
