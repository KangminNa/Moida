import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import type { VerbContext } from '../hands';
import { DeskProcess } from './desk-client';
import type { DeskNode } from './desk-tree';
import { DeskTree } from './desk-tree';
import { DesktopHand } from './desktop-hand';

// 목록(접근성 나무)으로 누르기와 사진의 좌표로 누르기를 진짜 창에서 견준다. MOIDA_DESK_READ=1 일 때만 (CI의 Windows · macOS)

const ON = process.env.MOIDA_DESK_READ === '1';
const WIN = process.platform === 'win32';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const TIMES = 5;

const rows = Array.from({ length: 14 }, (_, i) => {
  const n = i + 1;
  return `<tr><td>Order ${1000 + n * 37}</td><td>${['Paper', 'Ink', 'Cable', 'Desk'][i % 4]}</td><td><button onclick="hit(this)">Open ${n}</button> <button onclick="hit(this)">Edit ${n}</button> <label><input type=checkbox> Pick ${n}</label></td></tr>`;
}).join('');
const PAGE = `<!doctype html><meta charset=utf-8><title>Orders</title><style>body{font:14px sans-serif;margin:16px}td{padding:4px 14px}</style>
<h1>Orders</h1><p><input placeholder="Search"> <button onclick="hit(this)">Find</button> <a href="#a">Archive</a> <a href="#b">Reports</a></p>
<table>${rows}</table><script>function hit(b){b.style.background=b.style.background?'':'#fc0';document.title='Orders '+(+(document.title.split(' ')[1]||0)+1)}</script>`;

function median(all: number[]): number {
  return [...all].sort((a, b) => a - b)[Math.floor(all.length / 2)] ?? 0;
}

test('목록으로 누르기와 사진으로 누르기 견주기', { skip: !ON, timeout: 240_000 }, async (t) => {
  const path = DeskProcess.find();
  assert.ok(path);
  const desk = new DeskProcess(path);
  const hand = new DesktopHand(desk);
  const ctx: VerbContext = {
    signal: new AbortController().signal,
    scriptId: 'read-smoke',
    background: 'off',
    site: () => true,
    allows: () => true,
    ask: async () => true,
  };
  const run = (verb: string, args: Record<string, unknown> = {}) => {
    const v = hand.verbs[verb];
    assert.ok(v, verb);
    return v.run(args, ctx) as Promise<Record<string, unknown>>;
  };
  const kill = (name: string) => {
    try {
      if (WIN) execFileSync('taskkill', ['/IM', `${name}.exe`, '/F'], { stdio: 'ignore' });
      else execFileSync('/usr/bin/pkill', ['-x', name], { stdio: 'ignore' });
    } catch {
      // 이미 꺼졌다
    }
  };
  const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const dir = mkdtempSync(join(tmpdir(), 'moida-read-'));
  const file = join(dir, 'orders.html');
  writeFileSync(file, PAGE);
  t.after(() => {
    desk.close();
    for (const app of WIN ? ['msedge', 'notepad'] : ['Safari', 'TextEdit']) kill(app);
  });
  const perm = (await desk.call('perm')) as Record<string, unknown>;
  if (!WIN && (perm.accessibility !== true || perm.screen !== true)) {
    t.skip('권한이 없는 컴퓨터예요');
    return;
  }

  const url = pathToFileURL(file).href;
  if (WIN) {
    const own = ['--do-not-de-elevate', '--no-first-run', '--no-default-browser-check'];
    spawn(EDGE, [...own, `--user-data-dir=${dir}`, '--start-maximized', url], {
      detached: true,
      stdio: 'ignore',
    }).unref();
    spawn('explorer.exe', ['C:\\Windows\\System32'], { detached: true, stdio: 'ignore' }).unref();
  } else {
    execFileSync('/usr/bin/open', ['-a', 'Safari', file]);
    execFileSync('/usr/bin/open', ['/System/Applications']);
  }
  await pause(12_000);

  const plain = WIN ? 'notepad' : 'TextEdit';
  const cases = [
    { app: WIN ? 'msedge' : 'Safari', names: ['Open 3', 'Edit 7', 'Find', 'Open 12', 'Edit 1'] },
    { app: WIN ? 'explorer' : 'Finder', names: [] },
    { app: plain, names: WIN ? [] : ['bold', 'italic', 'underline', 'bold', 'italic'] },
  ];
  for (const { app, names } of cases) {
    try {
      const list = (await desk.call('windows', { app })) as {
        windows?: { window: string; title: string; app: string }[];
      };
      const w = (list.windows ?? []).find((x) => x.title && x.title !== 'Program Manager');
      if (app === plain) await run('open', { app });
      else {
        assert.ok(w, `${app} 창이 없다`);
        await run('window', { id: w.window, app: w.app });
      }
      await pause(1500);
      const front = (await desk.call('front')) as { window: string };
      const window = front.window;
      const took = async (op: string, args: Record<string, unknown>) => {
        const all: number[] = [];
        for (let i = 0; i < TIMES; i++) {
          const from = performance.now();
          await desk.call(op, args);
          all.push(performance.now() - from);
        }
        return Math.round(median(all));
      };
      const shot = { window, family: true, max: 240_000, area: 1_150_000 };
      const tree = new DeskTree();
      tree.take(await desk.call('tree', { window, max: 400 }));
      console.log(
        'READ',
        JSON.stringify({
          app,
          nodes: tree.all.length,
          tree: await took('tree', { window, max: 400 }),
          windows: await took('windows', { app }),
          shot: await took('shot', shot),
          thumb: await took('thumb', { window, family: true }),
          at: await took('at', { x: 300, y: 300 }),
        }),
      );

      // 모델에게 물을 거리: 사진 · 목록 · 정답 상자
      const photo = (await desk.call('shot', shot)) as Record<string, unknown>;
      tree.take(await desk.call('tree', { window, max: 400 }));
      const boxes: unknown[] = [];
      const seen = new Map<string, number>();
      for (const n of tree.all) seen.set(n.name, (seen.get(n.name) ?? 0) + 1);
      const kinds = /button|link|checkbox|tab|menuitem|textbox|cell|row|listitem|option/;
      const wants = (n: DeskNode) => n.name && seen.get(n.name) === 1 && kinds.test(n.role);
      for (const n of tree.all.filter(wants).slice(0, 80)) {
        const out = (await desk.call('box', { ref: n.ref }).catch(() => null)) as {
          box?: unknown;
        } | null;
        if (out?.box) boxes.push({ ref: n.ref, role: n.role, name: n.name, box: out.box });
      }
      const pack = JSON.stringify({
        app,
        width: photo.width,
        height: photo.height,
        monitor: photo.monitor,
        image: photo.image,
        tree: tree.text(8000),
        boxes,
      });
      const b64 = Buffer.from(pack).toString('base64');
      for (let i = 0; i * 8000 < b64.length; i++)
        console.log(`PACK ${app} ${i} ${b64.slice(i * 8000, (i + 1) * 8000)}`);

      // 한 단계의 시간: 이름으로 누르기(지금)와 사진의 좌표로 누르기(찍기 포함)
      const byName: number[] = [];
      const byPhoto: number[] = [];
      const changed: unknown[] = [];
      for (const name of names) {
        let from = performance.now();
        const out = await run('press', {
          role: WIN || app === 'Safari' ? 'button' : 'checkbox',
          name,
        });
        await run('shot');
        byName.push(performance.now() - from);
        changed.push(out.changed);
        await pause(600);
        const p = (await run('screen')) as {
          width: number;
          height: number;
          monitor: { x: number; y: number; w: number; h: number };
        };
        tree.take(await desk.call('tree', { window, max: 400 }));
        const node = tree.all.find((n) => n.name === name);
        assert.ok(node, name);
        const { box } = (await desk.call('box', { ref: node.ref })) as {
          box: { x: number; y: number; w: number; h: number };
        };
        const x = Math.round(((box.x + box.w / 2 - p.monitor.x) * p.width) / p.monitor.w);
        const y = Math.round(((box.y + box.h / 2 - p.monitor.y) * p.height) / p.monitor.h);
        const title = ((await desk.call('front')) as { title: string }).title;
        from = performance.now();
        await run('point', { x, y });
        await pause(100);
        await desk.call('thumb', { window, family: true });
        await desk.call('shot', shot);
        byPhoto.push(performance.now() - from);
        await pause(400);
        const after = ((await desk.call('front')) as { title: string }).title;
        changed.push(app === plain ? null : title !== after);
        await pause(300);
      }
      const ms = (all: number[]) => all.map((n) => Math.round(n));
      if (names.length > 0)
        console.log('STEP', JSON.stringify({ app, name: ms(byName), photo: ms(byPhoto), changed }));
    } catch (error) {
      console.log('MISS', app, String(error));
    }
  }
});
