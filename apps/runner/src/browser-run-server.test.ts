import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { after, before, describe, test } from 'node:test';
import { BrowseRunLog } from './browse-run-log';
import { BrowserHost } from './browser-host';
import { BrowsePlan } from './browser-mcp';
import { BrowserRun } from './browser-run';
import { CdpGate } from './cdp-gate';
import type { RunEvent } from './progress';
import { TestChromium } from './testing/test-chromium';

// browser_run 도구 서버 (2026-11-30, 브라우저 설계 1번 B단계). AI CLI가 띄우는 것과 같은 명령(BrowserRun.args)으로 띄우고
// 표준 입출력 MCP로 이야기한다: 도구 목록 · 코드 한 번 · stop()은 browser-stop.json과 같은 모양으로 쓰고 그 뒤로는 돌리지 않는다.

describe('browser_run 도구 서버 (실제 Chromium)', { skip: TestChromium.skip }, () => {
  let chromium: TestChromium;
  let host: BrowserHost;
  let site: Server;
  let base: string;
  let dir: string;

  before(async () => {
    site = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<title>글쓰기</title><input aria-label="제목"><button>게시</button>');
    });
    await new Promise<void>((done) => site.listen(0, '127.0.0.1', done));
    base = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
    chromium = await TestChromium.start();
    host = new BrowserHost(chromium.endpoint);
    dir = await mkdtemp(join(await realpath(tmpdir()), 'moida-run-server-'));
    await mkdir(join(dir, 'steps'));
  });

  after(async () => {
    host.close();
    await chromium.stop();
    site.closeAllConnections();
    site.close();
    await rm(dir, { recursive: true, force: true });
  });

  test('도구 목록 · 한 번 돌리기 · stop()은 멈춘 자리 파일로, 그 뒤로는 돌리지 않고, 호출은 기록으로 올린다', async () => {
    const gate = await CdpGate.open(host, [await host.openTab()], [base]);
    const plan = new BrowsePlan(
      [base],
      join(dir, 'steps'),
      null,
      gate.url,
      BrowseRunLog.files(dir),
    );
    const run = BrowserRun.for(plan);
    assert.ok(run, 'code 모드 · 관문이 있으면 붙인다');
    assert.equal(BrowserRun.for(new BrowsePlan([base], dir, null, gate.url)), null);
    const child = spawn(run.command, [...run.args], { stdio: ['pipe', 'pipe', 'inherit'] });
    const replies = new Map<number, Record<string, unknown>>();
    createInterface({ input: child.stdout }).on('line', (line) => {
      const message = JSON.parse(line) as { id?: number };
      if (typeof message.id === 'number') replies.set(message.id, message);
    });
    const ask = async (id: number, method: string, params: object = {}) => {
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
      for (let i = 0; i < 600 && !replies.has(id); i++) await new Promise((r) => setTimeout(r, 50));
      return replies.get(id) as { result?: Record<string, unknown>; error?: unknown };
    };
    const call = async (id: number, code: string) => {
      const reply = await ask(id, 'tools/call', { name: 'browser_run', arguments: { code } });
      const content = (reply.result?.content as { text: string }[] | undefined)?.[0]?.text ?? '{}';
      return JSON.parse(content) as Record<string, unknown>;
    };
    try {
      const init = await ask(1, 'initialize', { protocolVersion: '2025-06-18' });
      assert.equal(
        (init.result?.serverInfo as { name?: string } | undefined)?.name,
        'moida-browser-run',
      );
      const listed = await ask(2, 'tools/list');
      assert.deepEqual(
        ((listed.result?.tools ?? []) as { name: string }[]).map((t) => t.name),
        ['browser_run'],
      );
      const filled = await call(
        3,
        `await page.goto('${base}/write'); await page.getByRole('textbox', { name: '제목' }).fill('안녕'); return page.title()`,
      );
      assert.equal(filled.ok, true, String(filled.error));
      assert.equal(filled.value, '글쓰기');
      const stopped = await call(
        4,
        "return stop({ button: { role: 'button', name: '게시', nth: 0 }, note: '제목을 채웠어요' })",
      );
      assert.equal(stopped.ok, true, String(stopped.error));
      const stop = await BrowseRunLog.stop(join(dir, 'no-work-dir'), dir);
      assert.equal(stop?.kind, 'final_click');
      assert.equal(stop?.pageUrl, `${base}/write`);
      const after = await call(5, 'return 1');
      assert.equal(after.ok, false, '멈춘 뒤로는 돌리지 않는다');
      const noted: RunEvent[] = [];
      await BrowseRunLog.ship(dir, (event) => noted.push(event));
      assert.equal(noted.length, 2, '돌린 호출만 남는다 (멈춘 뒤의 거절은 돌리지 않았다)');
      assert.match(noted[0]?.body ?? '', /^browser_run \(.+초, 됨\) await page\.goto/);
      assert.match(noted[1]?.body ?? '', /멈춤/);
    } finally {
      child.stdin.end();
      await new Promise((done) => child.once('close', done));
      await gate.close();
    }
  });
});
