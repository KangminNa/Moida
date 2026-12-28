// 한 번 재고 지운다: 창 하나만 보고 위치로만 누르기가 얼마나 되는가
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { copyFileSync, mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { DeskProcess } from './desk-client';
import type { DeskWindowFull } from './desk-overview';

const WIN = process.platform === 'win32';
const EXE = WIN ? '.exe' : '';
const PAGE = `<!doctype html><meta charset="utf-8"><title>M</title><style>*{box-sizing:border-box}body{margin:0}
body>*{display:block;width:100%;height:20vh;font-size:24px;margin:0}#log{overflow:auto}</style>
<button>BTN</button><select aria-label="SEL"><option>one<option>two<option>three</select><button id="ask">ASK</button>
<textarea aria-label="TXT"></textarea><div id="log" tabindex="0" aria-label="LOG">${'<p>line</p>'.repeat(100)}</div><script>
let c=0,d=0;const q=(s)=>document.querySelector(s),t=q('textarea'),s=q('select'),l=q('#log');
const show=()=>{document.title='M c='+c+' t='+t.value.replace(/\\s/g,'')+(s.selectedIndex?' s='+s.value:'')+(d?' d='+d:'')+(l.scrollTop>1?' y=1':'')};
q('button').onclick=()=>{c++;show()};q('#ask').onclick=()=>{setTimeout(()=>{alert('ASK');d++;show()},50)};
t.oninput=show;s.onchange=show;l.onscroll=show;show();
fetch('/geo?t='+(outerHeight-innerHeight));t.onkeydown=(e)=>{if(e.key==='Enter')fetch('/enter')}</script>`;
const nap = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('probe', { timeout: 600_000 }, async () => {
  const desk = new DeskProcess(DeskProcess.find() ?? '');
  const running: ChildProcess[] = [];
  let geo = 0;
  const site = createServer((req, res) => {
    const m = /geo\?t=(\d+)/.exec(req.url ?? '');
    if (m) geo = Number(m[1]);
    if (req.url === '/enter') console.log('   (web Enter 받음)');
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(PAGE);
  });
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(site.address() as AddressInfo).port}/`;
  console.log('perm', JSON.stringify(await desk.call('perm')));
  const dir = mkdtempSync(join(tmpdir(), 'probe-'));
  const from = join(__dirname, '../../desk/person');
  const person = join(dir, `person${EXE}`);
  if (WIN)
    execFileSync(
      'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe',
      [
        '/nologo',
        '/codepage:65001',
        '/platform:x64',
        `/out:${person}`,
        '/r:System.Windows.Forms.dll',
        '/r:System.Drawing.dll',
        join(from, 'person.cs'),
      ],
      { stdio: 'inherit' },
    );
  else
    execFileSync('/usr/bin/swiftc', ['-O', '-o', person, join(from, 'person.swift')], {
      stdio: 'inherit',
    });
  const target = join(dir, `moidatarget${EXE}`);
  copyFileSync(person, target);
  const child = spawn(person, ['user'], { stdio: ['pipe', 'pipe', 'inherit'] });
  running.push(child);
  const waits: ((l: string) => void)[] = [];
  createInterface({ input: child.stdout! }).on('line', (l) => waits.shift()?.(l));
  const next = () => new Promise<string>((r) => waits.push(r));
  const say = (l: string) => {
    const a = next();
    child.stdin!.write(`${l}\n`);
    return a;
  };
  await next();
  const chrome = WIN
    ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
    : '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  const flags = [
    `--user-data-dir=${mkdtempSync(join(tmpdir(), 'p-'))}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-sync',
    '--window-position=330,40',
    '--window-size=600,640',
    ...(WIN ? ['--do-not-de-elevate'] : ['--use-mock-keychain']),
    url,
  ];
  for (const [app, exe, args] of [
    ['moidatarget', target, ['target']],
    [WIN ? 'chrome' : 'Google Chrome', chrome, flags],
  ] as [string, string, string[]][]) {
    console.log(`\n=== ${app}`);
    running.push(spawn(exe, args, { stdio: 'ignore' }));
    const look = async () =>
      ((await desk.call('windows', { app })) as { windows: DeskWindowFull[] }).windows.find((w) =>
        w.title.startsWith('M c='),
      );
    let w: DeskWindowFull | undefined;
    for (let i = 0; i < 80 && !w; i++) {
      await nap(250);
      w = await look();
    }
    if (!w?.rect) {
      console.log('창이 없다', JSON.stringify(await desk.call('windows')));
      continue;
    }
    await nap(2500);
    const window = w.window;
    const q = { window, quiet: true };
    const r = w.rect;
    const top = app === 'moidatarget' ? (WIN ? 31 : 28) : geo;
    const row = (i: number) => ({
      x: Math.round(r.x + r.w / 2),
      y: Math.round(r.y + top + ((r.h - top) * (i + 0.5)) / 5),
    });
    console.log('rect', JSON.stringify(r), 'top', top);
    for (const op of ['shot', 'thumb'] as const) {
      const ms: number[] = [];
      for (let i = 0; i < 4; i++) {
        const t = performance.now();
        await desk
          .call(op, { window, family: true, max: 240_000, area: 1_000_000 })
          .catch((e) => console.log(op, String(e)));
        ms.push(Math.round(performance.now() - t));
      }
      console.log(op, 'ms', ms.join(' '));
    }
    const step = async (name: string, run: () => Promise<unknown>) => {
      await say('start');
      const t = performance.now();
      const out = await run().then(
        (v) => v,
        (e) => `! ${(e as { code?: string }).code} ${String(e).slice(0, 120)}`,
      );
      const took = Math.round(performance.now() - t);
      await nap(400);
      const title = (await look())?.title;
      const s = JSON.parse(await say('stop'));
      console.log(
        `${name}: ${title} | ${took}ms flips=${s.flips} moves=${s.moves} lost=${s.sent - s.kept} extra=${s.extra} ${JSON.stringify(out) ?? ''}`,
      );
    };
    const click = (p: { x: number; y: number }, kind = 'click') =>
      desk.call('point', { ...q, ...p, do: kind, dy: 200 });
    const picture = async (name: string) => {
      const s = (await desk
        .call('shot', { window, family: true, max: 14_000, area: 130_000 })
        .catch((e) => ({ image: String(e) }))) as { image: string; monitor: unknown };
      console.log(`IMG ${app.replace(/ /g, '')}-${name} ${JSON.stringify(s.monitor)} ${s.image}`);
    };
    /** 위에서 아래로 훑어 그 이름이 있는 점 */
    const scan = async (names: string[]) => {
      const seen = new Set<string>();
      for (let y = r.y - 60; y < r.y + r.h + 60; y += 9)
        for (const fx of [0.5, 0.3, 0.7, 0.8, 0.9]) {
          const p = { x: Math.round(r.x + r.w * fx), y };
          const at = (await desk.call('at', { ...q, ...p }).catch(() => null)) as {
            name?: string;
          } | null;
          if (at?.name) seen.add(at.name);
          if (at?.name && names.includes(at.name)) return p;
        }
      throw new Error(`없음: ${[...seen].join(',').slice(0, 200)}`);
    };
    const mod = WIN ? 'ctrl' : 'cmd';
    await step('at BTN', () => desk.call('at', { ...q, ...row(0) }));
    await step('click BTN', () => click(row(0)));
    await step('click BTN again', () => click(row(0)));
    await step('click+text', async () => {
      await click(row(3));
      await desk.call('text', { ...q, text: 'hi가\nyo' });
    });
    await step('all+text', async () => {
      await desk.call('keys', { ...q, keys: `${mod}+a` });
      await nap(100);
      await desk.call('text', { ...q, text: 'zz' });
    });
    await step('enter', () => desk.call('keys', { ...q, keys: 'enter' }));
    await step('scroll', () => click(row(4), 'scroll'));
    await step('scroll up in LOG', () =>
      desk.call('point', { ...q, ...row(4), do: 'scroll', dy: 400 }),
    );
    await step('ASK first', async () => {
      await click(row(2));
      await nap(900);
      const all = (await desk.call('windows', { app })) as { windows: unknown[] };
      return all.windows;
    });
    await picture('ask1');
    const yes = async () => {
      const all = (await desk.call('windows', { app })) as { windows: DeskWindowFull[] };
      const box = all.windows.find((x) => x.window !== window)?.rect;
      let p = box
        ? { x: box.x + 138, y: box.y + 96 }
        : { x: Math.round(r.x + r.w * 0.797), y: r.y + 196 };
      if (!WIN) p = await scan(['YES', 'OK', '확인']);
      const at = await desk.call('at', { ...q, ...p }).catch((e) => String(e));
      await click(p);
      return at;
    };
    await step('press OK first', yes);
    await picture('ask2');
    await step('open SEL', async () => {
      const s = row(1);
      await click(WIN && app === 'moidatarget' ? { x: s.x, y: s.y - 32 } : s);
      await nap(500);
      await picture('sel');
    });
    await step('pick two', async () => {
      // 목록은 이름을 주지 않을 수 있다: 칸 아래 둘째 줄을 자리로 누른다
      const s = row(1);
      const p = app === 'moidatarget' ? { x: s.x, y: s.y + 45 } : { x: s.x, y: s.y + 70 };
      const at = await desk.call('at', { ...q, ...p });
      await click(p);
      return at;
    });
    await picture('picked');
    await step('open ASK', async () => {
      await click(row(2));
      await nap(700);
      await picture('ask');
    });
    await step('press YES', yes);
    await picture('end');
    running.pop()?.kill('SIGKILL');
    await nap(1000);
  }
  for (const c of running) c.kill('SIGKILL');
  desk.close();
  site.closeAllConnections();
  site.close();
});
