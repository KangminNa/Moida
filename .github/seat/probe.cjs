// 빌드한 손가락(moida-desk)으로 잰다: 사람이 옆 창에 치는 동안 동작 하나씩
const { spawn, execFileSync } = require('node:child_process');
const { createInterface } = require('node:readline');
const { mkdtempSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
function talk(exe, args) {
  const p = spawn(exe, args, { stdio: ['pipe', 'pipe', 'inherit'] });
  const wait = [];
  createInterface({ input: p.stdout }).on('line', (l) => wait.shift()?.(l));
  return { p, next: () => new Promise((r) => wait.push(r)), say(l) { const n = this.next(); p.stdin.write(`${l}\n`); return n; } };
}
const page = `file:///${join(__dirname, 'page.html').replaceAll('\\', '/')}`;
const flags = () => [`--user-data-dir=${mkdtempSync(join(tmpdir(), 'seat-'))}`, '--no-first-run', '--no-default-browser-check', '--disable-sync', '--do-not-de-elevate', '--force-renderer-accessibility', '--window-position=330,30', '--window-size=660,680', page];
const T = {
  forms: [join(__dirname, 'person.exe'), ['forms'], 'person'],
  wpf: [join(__dirname, 'person.exe'), ['wpf'], 'person'],
  chrome: ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', null, 'chrome'],
  edge: ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', null, 'msedge'],
  electron: [join(__dirname, 'node_modules/electron/dist/electron.exe'), [join(__dirname, 'main.js')], 'electron'],
  notepad: ['notepad.exe', [], 'notepad'],
};
(async () => {
  const user = talk(join(__dirname, 'person.exe'), ['user']);
  await user.next();
  const d = talk(process.env.DESK, []);
  let id = 0;
  const desk = async (op, args = {}) => { const r = JSON.parse(await d.say(JSON.stringify({ id: `i${++id}`, op, args }))); if (!r.ok) throw new Error(`${r.code}: ${r.message}`); return r.data; };
  for (const [name, [exe, args, app]] of Object.entries(T)) {
    if (name !== 'forms' && name !== 'wpf') try { execFileSync('taskkill', ['/F', '/IM', `${app}.exe`], { stdio: 'ignore' }); } catch {}
    const p = spawn(exe, args ?? flags(), { stdio: 'ignore' });
    let w;
    for (let i = 0; i < 60 && !w; i++) { await nap(250); w = (await desk('windows', { app })).windows.find((x) => name === 'notepad' || x.title.startsWith('M c=')); }
    if (!w) { console.log(name, '창 없음', JSON.stringify((await desk('windows')).windows.map((x) => [x.app, x.title]))); p.kill(); continue; }
    await nap(1500);
    const win = { window: w.window };
    const find = async (n) => {
      for (let i = 0; ; i++) {
        const { nodes } = await desk('tree', { ...win, max: 400 });
        const hit = nodes.find((x) => (name === 'notepad' ? /textbox|document/.test(x.role) : x.name === n));
        if (hit) return hit.ref;
        if (i > 8) throw new Error(`${n} 없음 ${JSON.stringify(nodes.slice(0, 12))}`);
        await nap(400);
      }
    };
    const act = (n, what, more = {}) => async () => desk('act', { ref: n, do: what, ...more });
    const title = async () => (await desk('windows', { app })).windows.find((x) => x.window === w.window)?.title;
    const step = async (label, run) => {
      const on = await user.say('start');
      let out; const t0 = Date.now();
      try { out = JSON.stringify(await run()); } catch (e) { out = e.message; }
      const ms = Date.now() - t0; await nap(450);
      const seen = JSON.parse(await user.say('stop'));
      const ok = seen.front0 && !seen.flips && !seen.moves && seen.kept === seen.sent && !seen.extra;
      console.log([name, label, ok ? '깨끗' : '방해', await title(), `${ms}ms`, out.slice(0, 120), `${JSON.stringify(seen)}`].join(' | '));
    };
    try {
      const q = { quiet: true };
      await step('옮기기', () => desk('place', { ...win, x: 350, y: 40, w: 640, h: 660 }));
      const [btn, txt, cmb] = name === 'notepad' ? [null, await find(), null] : [await find('BTN'), await find('TXT'), await find('CMB')];
      if (btn) await step('quiet 누르기', act(btn, 'tap', q));
      await step('quiet 글', act(txt, 'set', { value: 'hi가', ...q }));
      await step('quiet 글 바꾸기', act(txt, 'set', { value: 'yo나\nz', ...q }));
      await step('quiet Enter', () => desk('keys', { ...win, keys: 'enter', ...q }));
      await step('quiet 굴리기', act(txt, 'scroll', { value: 600, ...q }));
      await step('quiet 글 비우기', act(txt, 'set', { value: '', ...q }));
      if (cmb) await step('quiet 고르기', act(cmb, 'choose', { value: 'b', ...q }));
      if (btn) await step('UIA Invoke', act(btn, 'invoke'));
      await step('UIA SetValue', act(txt, 'set', { value: 'uu' }));
      if (cmb) { await step('UIA Expand', act(cmb, 'expand')); await step('UIA Collapse', act(cmb, 'collapse')); }
      const back = { ...win, x: 330, y: 30, w: 660, h: 680 };
      await step('돌려놓기', () => desk('place_back', back));
    } catch (e) { console.log(name, '멈춤', e.message); }
    p.kill(); if (app !== 'person') try { execFileSync('taskkill', ['/F', '/IM', `${app}.exe`], { stdio: 'ignore' }); } catch {}
    await nap(400);
  }
  user.p.kill(); d.p.kill(); process.exit(0);
})();
