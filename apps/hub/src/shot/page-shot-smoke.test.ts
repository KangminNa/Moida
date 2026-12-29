import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { FilePaths } from '../files/file-paths';
import { HandError, type VerbContext } from '../hands';
import type { LocalScripts } from '../local/local-scripts';
import { PcTools } from '../local/pc-tools';
import type { ScriptSpec } from '../script';
import { SecretMask } from '../secret-mask';
import { ShellHand } from '../shell/shell-hand';
import { ShellProcs } from '../shell/shell-procs';
import { browserExe } from './browser-exe';
import { PageCamera } from './page-camera';
import { PageShots } from './page-shots';
import { ShotBook } from './shot-book';

// 실제 브라우저로 끝까지 (docs/허브.md 5d-3장): 셸 손이 개발 서버를 켜고, pc_page_shot이 두 크기로 찍고, 바깥으로는 나가지 않는다.
// 브라우저가 없는 컴퓨터에서는 건너뛰고, MOIDA_SHOT_SMOKE=1(CI의 Windows · macOS)이면 꼭 돈다

const CHROMIUM = '/opt/pw-browsers/chromium';
if (existsSync(CHROMIUM)) process.env.MOIDA_HUB_BROWSER ??= CHROMIUM;
const SKIP = browserExe() === null && process.env.MOIDA_SHOT_SMOKE !== '1';
const TASK = '0193e000-0000-7000-8000-0000000000a1';

const SERVER = `
const page = '<!doctype html><meta name="viewport" content="width=device-width"><h1>로그인</h1>' +
  '<div style="width:574px;height:40px;background:#25d">넓은 단추</div>' +
  '<img src="http://example.com/a.png"><img src="/none.png">' +
  '<script>alert(1);console.error("쿠키가 없어요");</' + 'script>';
const s = require('node:http').createServer((q, r) => {
  r.statusCode = q.url === '/login' ? 200 : 404;
  r.setHeader('content-type', 'text/html; charset=utf-8');
  r.end(q.url === '/login' ? page : 'no');
});
setTimeout(() => s.listen(0, '127.0.0.1', () =>
  console.log('Local: http://localhost:' + s.address().port)), 300);
`;

function setup() {
  const base = mkdtempSync(join(tmpdir(), 'hub-shot-smoke-'));
  const root = join(base, 'repo');
  mkdirSync(root);
  writeFileSync(join(root, 'dev.cjs'), SERVER);
  const mask = new SecretMask({});
  const procs = new ShellProcs(mask);
  const camera = new PageCamera();
  const shots = new PageShots(
    procs,
    camera,
    new ShotBook(join(base, 'shots')),
    {
      shot: async () => {
        throw new Error('옛 서버');
      },
    },
    mask,
    () => {},
  );
  const hand = new ShellHand(new FilePaths(base), mask, procs, undefined, undefined, shots);
  const ctx = (scriptId: string, signal = AbortSignal.timeout(60_000)): VerbContext => ({
    scriptId,
    chat: TASK,
    signal,
    site: () => true,
    allows: (target) => target === root || target.endsWith('repo'),
    ask: async () => true,
  });
  const close = () => {
    procs.stopAll();
    camera.close();
  };
  return { root, hand, shots, ctx, close };
}

test('개발 서버를 켜고 두 크기로 찍어 Moda에게 준다', {
  skip: SKIP,
  timeout: 110_000,
}, async (t) => {
  const { root, hand, shots, ctx, close } = setup();
  t.after(close);
  const started = (await hand.verbs.start?.run(
    { argv: [process.execPath, 'dev.cjs'], cwd: root },
    ctx('s0'),
  )) as { procId: string };
  // 스크립트 한 단계를 손에 바로 넘기는 대역 (줄 · 권한은 pc-mcp · acting-lane 시험이 본다)
  let result: unknown = null;
  let spec: ScriptSpec | null = null;
  const scripts = {
    run: (_task: string, script: ScriptSpec) => {
      spec = script;
      return 's1';
    },
    wait: async () => {
      const step = spec?.steps[0] as { args: Record<string, unknown> };
      result = { outputs: [await hand.verbs.shot?.run(step.args, ctx('s1'))] };
      return { id: 's1', status: 'done', result };
    },
  } as unknown as LocalScripts;
  const tools = new PcTools(scripts, undefined, undefined, shots);
  const from = Date.now();
  const done = await tools.call(
    TASK,
    'pc_page_shot',
    {
      proc_id: started.procId,
      path: '/login',
      when: 'before',
    },
    false,
  );
  console.log(`찍는 데 ${Date.now() - from}ms`);
  assert.equal(done.isError, undefined, JSON.stringify(done.content[0]));
  assert.deepEqual(
    done.content.map((c) => c.type),
    ['text', 'image', 'image'],
  );
  for (const c of done.content.slice(1))
    assert.equal(Buffer.from(String(c.data), 'base64').subarray(0, 3).toString('hex'), 'ffd8ff');
  const photos = (
    result as {
      outputs: { photos: { width: number; wide: number; blocked: number; errors: string[] }[] }[];
    }
  ).outputs[0]?.photos;
  assert.deepEqual(
    photos?.map((p) => [p.width, p.wide > 150, p.blocked]),
    [
      [1280, false, 1],
      [390, true, 1],
    ],
  );
  assert.ok(photos?.[0]?.errors.some((e) => e.includes('쿠키가 없어요')));
  assert.ok(photos?.[0]?.errors.some((e) => e.includes('/none.png')));
});

test('멈추면 바로 끝나고 임시 폴더를 남기지 않는다', { skip: SKIP, timeout: 60_000 }, async () => {
  const left = () => readdirSync(tmpdir()).filter((n) => n.startsWith('moida-shot-')).length;
  const had = left();
  const camera = new PageCamera();
  const stop = new AbortController();
  const slow = camera.shoot('http://localhost:9/', stop.signal);
  setTimeout(() => stop.abort(), 30);
  await assert.rejects(slow);
  assert.equal(left(), had);
  const none = new PageCamera(() => null).shoot(
    'http://localhost:9/',
    new AbortController().signal,
  );
  await assert.rejects(none, (e) => e instanceof HandError && /Chrome이나 Edge/.test(e.message));
});
