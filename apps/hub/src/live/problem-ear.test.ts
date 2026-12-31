import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { test } from 'node:test';
import type { Json } from './cdp-shapes';
import { type Heard, titleOf, whenOf } from './problem';
import { ProblemEar } from './problem-ear';
import { SourceFinder } from './source-finder';
import { StepTape } from './step-tape';

const ORIGIN = 'http://localhost:5173';

/** 만든 코드 둘째 줄 → 원본 넷째 줄 */
const mapped = (source: string) => {
  const map = { version: 3, sources: [source], names: [], mappings: ';AAGA' };
  return `data:application/json;base64,${Buffer.from(JSON.stringify(map)).toString('base64')}`;
};

function setup() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'hub-ear-')));
  const cwd = join(root, 'apps/web');
  for (const dir of ['.git', 'apps/web/src', 'apps/web/node_modules/lib', 'packages/ui'])
    mkdirSync(join(root, dir), { recursive: true });
  writeFileSync(join(cwd, 'src/Cart.tsx'), 'a\nb\nc\n<img src="/img/hero-shot.png">\n');
  writeFileSync(join(cwd, 'node_modules/lib/index.js'), '');
  writeFileSync(join(root, 'packages/ui/button.tsx'), '');
  const finder = new SourceFinder(cwd, ORIGIN);
  const heard: Heard[] = [];
  const ear = new ProblemEar(
    finder,
    cwd,
    (text) => text.replace('sk-1234', '[비밀 1]'),
    (one) => void heard.push(one),
  );
  const script = (scriptId: string, url: string, sourceMapURL = '') =>
    ear.heard('Debugger.scriptParsed', { scriptId, url, sourceMapURL });
  const stack = (scriptId: string, lineNumber = 1) => ({
    callFrames: [{ scriptId, url: '', lineNumber, columnNumber: 0 }],
  });
  const places = async (at: number) =>
    (await heard[at]?.places())?.map(
      (p) => `${relative(root, p.file).split(sep).join('/')}:${p.line}`,
    );
  const ask = (requestId: string, path: string, type: string, by?: Json) =>
    ear.heard('Network.requestWillBeSent', {
      ...{ requestId, type, request: { url: ORIGIN + path }, initiator: { stack: by } },
    });
  const reply = (requestId: string, path: string, type: string, status: number, mimeType = '') =>
    ear.heard('Network.responseReceived', {
      ...{ requestId, type, response: { url: ORIGIN + path, status, mimeType } },
    });
  return { ear, heard, script, stack, places, ask, reply, finder };
}

test('소스맵으로 저장소의 줄을 찾고, 받은 것 · 저장소 밖은 자리가 아니다', async () => {
  const { ear, script, stack, places } = setup();
  const sources = [
    ['1', 'Cart.tsx', 'apps/web/src/Cart.tsx:4'],
    ['2', 'webpack://shop/./src/Cart.tsx?1a2b', 'apps/web/src/Cart.tsx:4'],
    ['3', 'turbopack:///[project]/packages/ui/button.tsx', 'packages/ui/button.tsx:4'],
    ['4', '../node_modules/lib/index.js', undefined],
    ['5', 'file:///etc/hosts', undefined],
  ] as const;
  for (const [id, source] of sources) {
    script(id, `${ORIGIN}/src/Cart.tsx`, mapped(source));
    ear.heard('Runtime.exceptionThrown', {
      exceptionDetails: { exception: { description: `Error: ${id}` }, stackTrace: stack(id) },
    });
  }
  for (const [at, [, source, want]] of sources.entries())
    assert.deepEqual(await places(at), want ? [want] : [], source);
});

test('같은 오류는 한 번만, 비밀은 가리고, 빌드 오류는 글에 적힌 자리로', async () => {
  const { ear, heard, script, stack, places, finder } = setup();
  script('1', `${ORIGIN}/src/Cart.tsx`);
  const text = "TypeError: Cannot read properties of undefined (reading 'rate') sk-1234";
  ear.heard('Runtime.exceptionThrown', {
    exceptionDetails: { exception: { description: `${text}\n  at x` }, stackTrace: stack('1') },
  });
  const say = (...args: Json[]) =>
    ear.heard('Runtime.consoleAPICalled', { type: 'error', args, stackTrace: stack('1') });
  say({ value: 'The above error occurred in the <Cart> component' });
  assert.equal(heard.length, 1);
  assert.match(heard[0]?.text ?? '', /\[비밀 1\]$/);
  assert.equal(titleOf(heard[0] as Heard), 'rate 읽기 실패 · 앞의 값이 undefined예요');
  assert.deepEqual(await places(0), ['apps/web/src/Cart.tsx:2']);

  const file = join(finder.root, 'apps/web/src/Cart.tsx');
  say({ value: `[vite] Internal Server Error\n${file}:3:7 Unexpected token` });
  assert.equal(heard[1]?.build, true);
  assert.deepEqual(await places(1), ['apps/web/src/Cart.tsx:3']);
  say(
    { value: '재고 %s %o' },
    { value: 3 },
    { preview: { description: 'Object', properties: [{ name: 'left', value: '-1' }] } },
  );
  assert.equal(heard[2]?.text, '재고 3 {left: -1}');
});

test('실패한 요청은 부른 줄로, 그림은 이름을 적은 줄로, HTML이 온 JSON도 안다', async () => {
  const { ear, heard, script, stack, places, ask, reply } = setup();
  script('1', `${ORIGIN}/src/Cart.tsx`);
  ask('1', '/api/points?key=1', 'Fetch', stack('1', 0));
  reply('1', '/api/points?key=1', 'Fetch', 500);
  ask('2', '/img/hero-shot.png', 'Image');
  reply('2', '/img/hero-shot.png', 'Image', 404);
  ask('3', '/favicon.ico', 'Other');
  reply('3', '/favicon.ico', 'Other', 404);
  assert.deepEqual(
    heard.map((h) => h.text),
    ['응답 500 · /api/points', '응답 404 · /img/hero-shot.png'],
  );
  assert.deepEqual(await places(0), ['apps/web/src/Cart.tsx:1']);
  assert.deepEqual(await places(1), ['apps/web/src/Cart.tsx:4']);

  ask('4', '/api/orders', 'Fetch', stack('1', 2));
  reply('4', '/api/orders', 'Fetch', 200, 'text/html');
  ear.heard('Runtime.exceptionThrown', {
    exceptionDetails: {
      exception: {
        description: `SyntaxError: Unexpected token '<', "<!doctype " is not valid JSON`,
      },
    },
  });
  assert.equal(heard[2]?.text, 'JSON이 아니라 HTML이 왔어요 · /api/orders');
  assert.deepEqual(await places(2), ['apps/web/src/Cart.tsx:3']);

  // 일부러 막은 바깥과 옮기며 그만둔 것은 문제가 아니다
  ear.heard('Network.requestWillBeSent', {
    ...{ requestId: '5', type: 'Font', request: { url: 'https://fonts.example/a.woff2' } },
  });
  ear.heard('Network.loadingFailed', { requestId: '5', errorText: 'net::ERR_PROXY_CONNECTION' });
  ask('6', '/api/slow', 'Fetch');
  ear.heard('Network.loadingFailed', { requestId: '6', errorText: 'net::ERR_ABORTED' });
  assert.equal(heard.length, 3);
});

test('한 순서: 이어 쓴 글은 마지막 것만, 비밀 칸의 글은 없고, 모르는 모양은 버린다', () => {
  const tape = new StepTape();
  tape.start('/cart');
  const take = (step: Json) => tape.take(JSON.stringify(step));
  const code = { css: '#code', tag: 'INPUT', name: '쿠폰' };
  take({ kind: 'fill', ...code, text: 'S' });
  take({ kind: 'fill', ...code, text: 'SUMMER' });
  take({ kind: 'secret', css: '#pw', tag: 'INPUT', name: '비밀번호', text: '1234' });
  take({ kind: 'press', css: null, tag: 'BUTTON', name: '쿠폰 적용' });
  take({ kind: 'press', css: 'x', tag: '<b>', name: '' });
  tape.take('null');
  tape.take('{');
  assert.deepEqual(tape.list, [
    { kind: 'fill', ...code, text: 'SUMMER' },
    { kind: 'secret', css: '#pw', tag: 'INPUT', name: '비밀번호' },
    { kind: 'press', css: null, tag: 'BUTTON', name: '쿠폰 적용' },
  ]);
  assert.equal(whenOf(tape.list), '쿠폰 적용');
  for (let i = 0; i < 50; i++) take({ kind: 'key', key: 'Tab' });
  assert.equal(tape.long, true);
  tape.start('/');
  assert.deepEqual([tape.long, tape.list.length], [false, 0]);
});
