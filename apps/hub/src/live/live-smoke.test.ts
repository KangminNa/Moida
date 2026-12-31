import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { FilePaths } from '../files/file-paths';
import type { VerbContext } from '../hands';
import type { LocalScripts } from '../local/local-scripts';
import { PcTools } from '../local/pc-tools';
import type { ScriptSpec } from '../script';
import { SecretMask } from '../secret-mask';
import { ShellHand } from '../shell/shell-hand';
import { ShellProcs } from '../shell/shell-procs';
import { browserExe } from '../shot/browser-exe';
import type { LiveFrame } from './live-cast';
import { LiveDesk } from './live-desk';
import type { LiveView } from './live-view';

// 실제 브라우저로 끝까지 (docs/허브.md 5d-10장): Moda가 눌러 문제를 찾고, 줄을 알고, 고친 뒤 같은 순서로 다시 눌러 확인한다.
// 브라우저가 없는 컴퓨터에서는 건너뛰고, MOIDA_SHOT_SMOKE=1(CI의 Windows · macOS)이면 꼭 돈다

const CHROMIUM = '/opt/pw-browsers/chromium';
if (existsSync(CHROMIUM)) process.env.MOIDA_HUB_BROWSER ??= CHROMIUM;
const SKIP = browserExe() === null && process.env.MOIDA_SHOT_SMOKE !== '1';
const TASK = '0193e000-0000-7000-8000-0000000000a1';
const CHAT = '0193e000-0000-7000-8000-0000000000c1';

const SERVER = `
const { readFileSync } = require('node:fs');
const page = '<!doctype html><meta charset="utf-8"><title>장바구니</title><h1>장바구니</h1>' +
  '<label>쿠폰 <input id="code"></label><button style="position:fixed;left:600px;top:300px;width:120px;height:40px">쿠폰 적용</button><button>주문 삭제</button><button>주문 보기</button>' +
  '<p id="out"></p><script src="/src/cart.js"></' + 'script>';
const s = require('node:http').createServer((q, r) => {
  if (q.url === '/api/orders') { r.statusCode = 500; return r.end('no'); }
  if (q.url.startsWith('/src/')) {
    r.setHeader('content-type', 'text/javascript; charset=utf-8');
    return r.end(readFileSync(__dirname + q.url));
  }
  if (q.url !== '/cart' && q.url !== '/') { r.statusCode = 404; return r.end('no'); }
  r.setHeader('content-type', 'text/html; charset=utf-8');
  r.end(page);
});
s.listen(0, '127.0.0.1', () => console.log('Local: http://localhost:' + s.address().port));
`;

const cart = (line: string) => `const [apply, drop, orders] = document.querySelectorAll('button');
const out = document.querySelector('#out');
apply.addEventListener('click', () => {
  const coupon = { code: document.querySelector('#code').value };
  ${line}
});
drop.addEventListener('click', () => { out.textContent = '지웠어요'; });
orders.addEventListener('click', async () => {
  await fetch('/api/orders');
});
`;
const BROKEN = cart("out.textContent = coupon.code + ' ' + coupon.rate.toFixed(1);");
const FIXED = cart("out.textContent = coupon.code + ' ' + (coupon.rate ?? 0).toFixed(1);");

const until = async (what: string, ok: () => boolean) => {
  const from = Date.now();
  while (!ok()) {
    if (Date.now() - from > 15_000) assert.fail(`기다렸지만: ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
};

function setup() {
  const base = mkdtempSync(join(tmpdir(), 'hub-live-smoke-'));
  const root = join(base, 'repo');
  mkdirSync(join(root, '.git'), { recursive: true });
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'dev.cjs'), SERVER);
  writeFileSync(join(root, 'src/cart.js'), BROKEN);
  const mask = new SecretMask({});
  const procs = new ShellProcs(mask);
  const views: LiveView[] = [];
  const frames: LiveFrame[] = [];
  const live = new LiveDesk(procs, mask, () => 'https://moida.example', {
    tell: (view) => void views.push(view),
    frame: (frame) => {
      frames.push(frame);
      void live.press({ do: 'live', act: 'drawn', n: frame.n }, null);
    },
  });
  const hand = new ShellHand(new FilePaths(base), mask, procs, undefined, undefined, null, live);
  const asked: string[] = [];
  const ctx = (scriptId: string): VerbContext => ({
    scriptId,
    chat: TASK,
    signal: AbortSignal.timeout(60_000),
    site: () => true,
    allows: () => true,
    ask: async (what) => {
      asked.push(what);
      return true;
    },
  });
  const start = async () => {
    const got = (await hand.verbs.start?.run(
      { argv: [process.execPath, 'dev.cjs'], cwd: root },
      ctx('0'),
    )) as { procId: string };
    return got.procId;
  };
  let n = 0;
  const scripts = {
    run: (_task: string, spec: ScriptSpec) => {
      const id = `s${++n}`;
      const step = spec.steps[0];
      assert.equal(step?.kind, 'exact');
      results.set(
        id,
        hand.verbs[step?.kind === 'exact' ? step.verb : '']?.run(
          step?.kind === 'exact' ? (step.args ?? {}) : {},
          ctx(id),
        ) as Promise<unknown>,
      );
      return id;
    },
    wait: async (_task: string, id: string) => ({
      id,
      state: 'done',
      steps: [{ i: 0, state: 'done', out: await results.get(id) }],
    }),
  };
  const results = new Map<string, Promise<unknown>>();
  const none = undefined;
  const local = scripts as unknown as LocalScripts;
  const tools = new PcTools(local, none, none, none, none, none, live);
  const call = async (name: string, args: Record<string, unknown>) => {
    const { content } = await tools.call(TASK, name, args, null);
    return content as { type: string; text?: string; data?: string }[];
  };
  const close = () => {
    procs.stopAll();
    live.close();
  };
  const stop = () => procs.stopAll();
  return { root, live, start, call, views, frames, asked, stop, close };
}

test('눌러서 난 문제의 줄을 알고, 고친 뒤 같은 순서로 다시 눌러 확인한다', {
  skip: SKIP,
  timeout: 110_000,
}, async (t) => {
  const { root, live, start, call, views, frames, asked, close } = setup();
  t.after(close);
  const proc_id = await start();

  const opened = (await call('pc_page_use', { proc_id, path: '/cart' }))[1]?.text ?? '';
  const n = Number(/(\d+)\D*쿠폰/.exec(opened.split('\n\n')[1] ?? '')?.[1]);
  assert.ok(n > 0, opened);
  const first = await call('pc_page_use', {
    proc_id,
    do: [{ fill: [{ n, text: 'SUMMER' }] }, { press: '쿠폰 적용' }],
  });
  const text = first[1]?.text ?? JSON.stringify(first);
  assert.match(text, /reading 'toFixed'/, text);
  assert.match(text, /src\/cart\.js:5/);
  assert.match(text, /쿠폰 적용/);
  assert.doesNotMatch(first[0]?.text ?? '', /toFixed/, '서버의 기록에는 페이지의 글을 싣지 않는다');

  // 앱의 탭을 열면 같은 화면이 흘러온다
  await live.press({ do: 'live', act: 'look', chatId: CHAT, copy: null, show: true }, root);
  await until('화면', () => frames.length > 0);
  await until('문제 카드', () => (views.at(-1)?.problems[0]?.before ?? null) !== null);
  const card = views.at(-1)?.problems[0];
  assert.equal(card?.when, '쿠폰 적용');
  assert.equal(card?.title, 'toFixed 읽기 실패 · 앞의 값이 undefined예요');
  assert.deepEqual(card?.places[0], { file: 'src/cart.js', line: 5 });

  await call('pc_page_problems', { proc_id, id: 1, why: '쿠폰에 할인율이 없을 때가 있어요' });
  const still = await call('pc_page_problems', { proc_id, id: 1, again: true });
  assert.match(still[1]?.text ?? '', /"state":"again"/, '고치지 않았으면 또 난다');

  writeFileSync(join(root, 'src/cart.js'), FIXED);
  const fixed = await call('pc_page_problems', { proc_id, id: 1, again: true });
  assert.match(fixed[1]?.text ?? '', /"state":"fixed"/, fixed[1]?.text);
  assert.equal(fixed[2]?.type, 'image');
  await until('고친 뒤 사진', () => Boolean(views.at(-1)?.problems[0]?.after));
  assert.equal(views.at(-1)?.problems[0]?.why, '쿠폰에 할인율이 없을 때가 있어요');

  // 실패한 요청은 부른 줄로, 지우기는 한 번 묻는다
  const more = await call('pc_page_use', {
    proc_id,
    do: [{ press: '주문 보기' }, { press: '주문 삭제' }, { press: '주문 삭제' }],
    photo: true,
  });
  assert.match(more[1]?.text ?? '', /응답 500 · \/api\/orders/);
  assert.match(more[1]?.text ?? '', /src\/cart\.js:9/);
  assert.equal(more[2]?.type, 'image');
  assert.equal(asked.length, 1, asked.join('\n'));
});

test('사람이 앱의 화면에서 눌러도 찾고, 개발 서버가 꺼져도 찾은 것은 남는다', {
  skip: SKIP,
  timeout: 110_000,
}, async (t) => {
  const { root, live, start, call, views, frames, stop, close } = setup();
  t.after(close);
  const proc_id = await start();
  await new Promise((r) => setTimeout(r, 1000));
  await live.press({ do: 'live', act: 'look', chatId: CHAT, copy: null, show: true }, root);
  await until('저절로 열림', () => views.at(-1)?.open === true && views.at(-1)?.busy === null);
  await live.press({ do: 'live', act: 'open', path: '/cart', size: null }, null);
  await until('화면', () => frames.length > 0);
  for (const kind of ['move', 'down', 'up'] as const)
    await live.press(
      { do: 'live', act: 'mouse', kind, x: 650, y: 320, count: 1, held: false },
      null,
    );
  await until('사람이 찾은 문제', () => (views.at(-1)?.problems.length ?? 0) > 0);
  assert.equal(views.at(-1)?.problems[0]?.when, '쿠폰 적용');

  await call('pc_page_use', { proc_id, path: '/cart', size: 'phone' });
  await until('휴대폰 크기', () => frames.at(-1)?.width === 390);
  assert.equal(views.at(-1)?.size, 'phone');

  stop();
  await until('꺼짐', () => {
    live.changed();
    return views.at(-1)?.open === false && views.at(-1)?.ready === false;
  });
  assert.equal(views.at(-1)?.problems.length, 1, '찾은 문제는 남는다');
  const off = await call('pc_page_use', { proc_id }).catch(String);
  assert.match(JSON.stringify(off), /꺼져 있어요/, JSON.stringify(off));
});
