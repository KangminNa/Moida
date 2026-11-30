import assert from 'node:assert/strict';
import { mkdtemp, readdir, realpath, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { pause } from './backoff';
import { BrowserHost } from './browser-host';
import { BrowserRepl } from './browser-repl';
import { CdpGate } from './cdp-gate';
import { IntegrationExec } from './integration-exec';
import { IntegrationRules } from './integration-rules';
import { TestChromium } from './testing/test-chromium';

// browser_run의 실행 칸 (2026-11-30, 브라우저 설계 1번 B단계). 실제 Chromium + 관문(바깥 가로채기)으로 본다:
// 여러 동작을 한 번에, 호출 사이에 state가 남고, 허용 출처 밖으로는 새 탭에서도 요청이 0번, 시간을 넘기면 다시 붙는다.

describe('browser_run 규칙 검사 (browse)', () => {
  test('페이지 스크립트 · CDP · 모듈 · 프로세스에 닿는 이름은 막고, 보통 Playwright 동작은 둔다', () => {
    for (const code of [
      'return await page.evaluate("1")',
      'return page.locator("a").evaluateAll((x) => x.length)',
      'return await page.$eval("a", (a) => a.href)',
      'await page.waitForFunction("1")',
      'return require("node:fs")',
      'return process.env',
      'globalThis.x = 1',
      'return page.context().cookies()',
      'await page.route("**", (r) => r.abort())',
    ])
      assert.ok(IntegrationRules.problems(code, 'browse').length > 0, code);
    const ok = `await page.goto(state.url);
await page.getByRole('textbox', { name: '제목' }).fill('안녕');
await page.keyboard.insertText('본문');
return read('#out');`;
    assert.deepEqual(IntegrationRules.problems(ok, 'browse'), []);
    assert.deepEqual(
      IntegrationRules.problems('return page.evaluate', 'read').length > 0,
      false,
      '사이트 도구 규칙은 그대로다',
    );
  });
});

describe('browser_run 실행 칸 (실제 Chromium)', { skip: TestChromium.skip }, () => {
  let chromium: TestChromium;
  let host: BrowserHost;
  let site: Server;
  let outside: Server;
  let base: string;
  let away: string;
  let hits = 0;
  let steps: string;

  before(async () => {
    outside = createServer((_req, res) => {
      hits += 1;
      res.end('outside');
    });
    await new Promise<void>((done) => outside.listen(0, '127.0.0.1', done));
    // 다른 출처: 같은 서버라도 localhost는 127.0.0.1과 출처가 다르다
    away = `http://localhost:${(outside.address() as AddressInfo).port}`;
    site = createServer((req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      if (req.url === '/leak')
        return res.end(
          `<title>새는 화면</title><img src="${away}/pixel.png"><script>fetch('${away}/api').catch(() => {}); setTimeout(() => window.open('${away}/popup'), 50)</script>`,
        );
      res.end(
        `<title>글쓰기</title><input aria-label="제목" id="t"><button onclick="document.querySelector('#out').textContent = '받음: ' + document.querySelector('#t').value">확인</button><p id="out"></p>`,
      );
    });
    await new Promise<void>((done) => site.listen(0, '127.0.0.1', done));
    base = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
    chromium = await TestChromium.start();
    host = new BrowserHost(chromium.endpoint);
    await host.openTab(`${base}/someone-else`);
    steps = await mkdtemp(join(await realpath(tmpdir()), 'moida-run-steps-'));
  });

  after(async () => {
    host.close();
    await chromium.stop();
    for (const server of [site, outside]) {
      server.closeAllConnections();
      server.close();
    }
    await rm(steps, { recursive: true, force: true });
  });

  const opened = async () => {
    const gate = await CdpGate.open(host, [await host.openTab()], [base]);
    const playwright = await realpath(IntegrationExec.playwrightCore());
    return { gate, repl: new BrowserRepl({ gate: gate.url, playwright, steps }) };
  };

  test('여러 동작을 한 번에 돌리고, state는 다음 호출까지 남으며, 이 일의 탭만 보인다', async () => {
    const { gate, repl } = await opened();
    try {
      const first = await repl.run(`
await page.goto('${base}/write');
await page.getByRole('textbox', { name: '제목' }).fill('안녕');
await page.getByRole('button', { name: '확인' }).click();
state.count = 7;
console.log('채웠어요');
await shot('채움');
return read('#out');`);
      assert.equal(first.ok, true, first.error);
      assert.equal(first.value, '받음: 안녕');
      assert.equal(first.logs, '채웠어요');
      assert.equal(first.title, '글쓰기');
      assert.equal(first.tabs?.length, 1, '다른 사람의 탭은 보이지 않는다');
      const second = await repl.run('return state.count + 1');
      assert.equal(second.value, 8);
      const aria = await repl.run(`return aria('button')`);
      assert.match(String(aria.value), /button "확인"/);
      assert.ok(
        (await readdir(steps)).some((n) => n.endsWith('.jpeg')),
        '화면을 폴더에 남긴다',
      );
    } finally {
      await repl.close();
      await gate.close();
    }
  });

  test('허용 출처 밖으로는 화면 · fetch · 새 탭 어디서도 요청이 가지 않는다', async () => {
    const { gate, repl } = await opened();
    try {
      hits = 0;
      const leak = await repl.run(
        `await page.goto('${base}/leak'); await wait(1500); return (await tabs()).length`,
      );
      assert.equal(leak.ok, true, leak.error);
      const blocked = await repl.run(`await open('${away}/direct')`);
      assert.equal(blocked.ok, false);
      assert.match(blocked.error ?? '', /허용 출처 밖이에요/);
      const moved = await repl.run(`await page.goto('${away}/moved')`);
      assert.equal(moved.ok, false);
      await pause(500);
      assert.equal(hits, 0, '바깥 서버에 닿은 요청이 없다');
    } finally {
      await repl.close();
      await gate.close();
    }
  });

  test('시간을 넘기면 멈추고, 다음 호출에서 다시 붙는다 (탭은 남고 state는 비워진다)', async () => {
    const { gate, repl } = await opened();
    try {
      await repl.run(`await page.goto('${base}/again'); state.kept = 1`);
      const slow = await repl.run('await wait(10000)', 1_500);
      assert.equal(slow.ok, false);
      assert.match(slow.error ?? '', /멈췄어요/);
      const back = await repl.run('return [page.url(), state.kept ?? null]');
      assert.equal(back.ok, true, back.error);
      assert.deepEqual(back.value, [`${base}/again`, null]);
    } finally {
      await repl.close();
      await gate.close();
    }
  });

  test('stop()은 멈춘 자리를 답에 싣고, 막힌 코드는 돌리지 않는다', async () => {
    const { gate, repl } = await opened();
    try {
      const stopped = await repl.run(
        `await page.goto('${base}/write'); return stop({ button: { role: 'button', name: '확인', nth: 0 }, note: '채웠어요' })`,
      );
      assert.equal(stopped.ok, true, stopped.error);
      assert.deepEqual(stopped.stop, {
        stop: 'final_click',
        page_url: `${base}/write`,
        button: { role: 'button', name: '확인', nth: 0 },
        note: '채웠어요',
      });
      const refused = await repl.run('return process.env');
      assert.equal(refused.ok, false);
      assert.match(refused.error ?? '', /규칙 검사/);
    } finally {
      await repl.close();
      await gate.close();
    }
  });

  test('help()는 같이 하기로 멈추고 지금 주소를 싣는다 (2026-11-30)', async () => {
    const { gate, repl } = await opened();
    try {
      const stopped = await repl.run(
        `await page.goto('${base}/write'); return help({ reason: '발행 버튼이 안 보여요', ask: '분류를 골라 주세요' })`,
      );
      assert.equal(stopped.ok, true, stopped.error);
      assert.deepEqual(stopped.stop, {
        stop: 'help',
        page_url: `${base}/write`,
        reason: '발행 버튼이 안 보여요',
        ask: '분류를 골라 주세요',
      });
      const bad = await repl.run(`return help('막힘')`);
      assert.equal(bad.ok, false);
    } finally {
      await repl.close();
      await gate.close();
    }
  });

  test('upload()는 파일 칸 앞에서 멈추고, AI 코드가 직접 파일을 넣지(setInputFiles) 못한다 (2026-11-30)', async () => {
    const { gate, repl } = await opened();
    try {
      const id = '00000000-0000-7000-8000-0000000000b1';
      const stopped = await repl.run(
        `await page.goto('${base}/write'); return upload({ field: { role: 'button', name: '사진', nth: 0 }, files: ['${id}'], note: '그림' })`,
      );
      assert.equal(stopped.ok, true, stopped.error);
      assert.deepEqual(stopped.stop, {
        stop: 'upload',
        page_url: `${base}/write`,
        field: { role: 'button', name: '사진', nth: 0 },
        files: [id],
        note: '그림',
      });
      const direct = await repl.run(`await page.locator('input').setInputFiles('/etc/hostname')`);
      assert.equal(direct.ok, false);
      assert.match(direct.error ?? '', /규칙 검사/);
    } finally {
      await repl.close();
      await gate.close();
    }
  });
});
