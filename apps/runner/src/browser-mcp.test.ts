import assert from 'node:assert/strict';
import { type ChildProcess, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { after, afterEach, before, beforeEach, describe, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { pause } from './backoff';
import { BrowseJob } from './browse-job';
import { BrowserHost } from './browser-host';
import { BrowsePlan, BrowserMcp } from './browser-mcp';
import { BrowserPages } from './browser-page';
import { DevToolsSession } from './browser-tabs';
import { CdpGate } from './cdp-gate';
import { ClaudeCli } from './claude-cli';
import { ClaudeStream } from './claude-stream';
import { CodexCli } from './codex-cli';
import { CodexStream } from './codex-stream';
import { Job } from './job';
import { Json } from './json';
import { ToolRefused } from './mcp-client';
import { RunnerAbility } from './runner-ability';
import { RunnerConfig } from './runner-config';
import { REPO_PROMPTS } from './testing/repo-prompts';
import { TestChromium } from './testing/test-chromium';

// 브라우저 작업(browse): browser_job의 답으로 사이트를 정하고(대상 없는 일은 거절, B4), 그 일에만 Playwright MCP를 붙이고,
// 격리 검사가 그 일에만 playwright를 허락한다. 실제 시험은 진짜 Chromium + 진짜 Playwright MCP로 본다:
// 사이트 일은 허용 출처만 열리고 MCP가 끝나도 채운 탭이 남는다(결재된 클릭의 전제).

const browseJob = (kind = 'browse') =>
  Job.from(
    Json.of({
      task: { id: 't1', kind, title: '블로그 글 준비', payload: {} },
      instruction: '이 소재로 글을 채워 주세요',
      agent: { name: '브라우저 에이전트', role: '', tool: 'claude' },
      run_token: 'run-token',
    }),
  );
const SITE = {
  id: 's1',
  version: 2,
  name: '블로그',
  start_url: 'https://blog.example/write',
  origins: ['https://blog.example', 'javascript:alert(1)', 'https://a.example/path'],
};
/** 러너가 사이트 일로 받은 작업 (BrowseStage.aiJob이 하는 일) */
const siteJob = (origins: readonly string[], outputDir = '/tmp/steps', job = browseJob()) =>
  job.withBrowse(new BrowsePlan(origins, outputDir), '# 사이트');

describe('브라우저 작업의 설정 (러너)', () => {
  test('browser_job의 답: 사이트 일은 사이트 값(모양이 틀린 출처는 버림) · 로그인 필요 · 붙잡은 페이지, 대상이 없으면 거절 (B4)', () => {
    const site = BrowseJob.from(
      Json.of({
        mode: 'site',
        site: SITE,
        login_needed: true,
        held: { click_id: 'c1', page_url: 'https://blog.example/write?d=1', tab_id: 'T1' },
      }),
    );
    assert.deepEqual(site.site.origins, ['https://blog.example']);
    assert.equal(site.loginNeeded, true);
    assert.equal(site.held?.pageUrl, 'https://blog.example/write?d=1');
    assert.throws(
      () => BrowseJob.from(Json.of({ mode: 'explore', site: null, held: null })),
      (e: Error) => e instanceof ToolRefused && e.message === BrowseJob.NO_EXPLORE,
      '옛 서버의 둘러보기 답은 받지 않는다',
    );
    assert.equal(site.clickPlan, null, '옛 서버 · 계획 없음');
    const planned = BrowseJob.from(
      Json.of({
        mode: 'site',
        site: {
          id: 's1',
          version: 1,
          name: '지도',
          start_url: 'https://map.example',
          origins: ['https://map.example'],
        },
        click_plan: { id: 'p1', summary: '12곳 저장', max_clicks: 12, used: 2, left: 10 },
      }),
    );
    assert.deepEqual(
      [planned.clickPlan?.id, planned.clickPlan?.summary, planned.clickPlan?.left],
      ['p1', '12곳 저장', 10],
    );
  });

  test('지시문 틀 site: 사이트 일 · 붙잡은 페이지', () => {
    const site = REPO_PROMPTS.fill('site', {
      name: '블로그',
      start: 'https://blog.example/write',
      origins: 'https://blog.example',
      held: 'https://blog.example/write?d=1',
    });
    assert.match(site, /# 사이트: 블로그[\s\S]*갈 수 있는 출처: https:\/\/blog\.example/);
    assert.match(site, /browser-stop\.json/);
    assert.match(site, /붙잡아 두었던 페이지: https:\/\/blog\.example\/write\?d=1/);
    assert.match(site, /"stop": "click_plan"/, '여러 번 누르는 일은 계획으로 멈춘다');
    assert.doesNotMatch(site, /승인된 누르기 계획/);
    const planned = REPO_PROMPTS.fill('site', {
      name: '지도',
      start: 'https://map.example',
      origins: 'https://map.example',
      plan: "'대구 여행' 목록에 12곳 저장",
      left: 10,
    });
    assert.match(planned, /승인된 누르기 계획: '대구 여행' 목록에 12곳 저장 \(남은 횟수 10번\)/);
    assert.match(planned, /browser_press \{[\s\S]*browser_press_result/);
    assert.match(site, /playwright MCP 도구로 움직입니다/);
    assert.doesNotMatch(site, /browser_run/, 'browser_run은 지웠다 (2026-12-03 D7)');
    assert.match(site, /"stop": "upload"/, '파일 올리기는 browser-stop.json으로 멈춘다');
    assert.match(site, /돌려주면[\s\S]*browser_snapshot/, '사람이 돌려주면 화면을 다시 읽는다');
    const job = siteJob(['https://blog.example']);
    const prompt = job.prompt(REPO_PROMPTS, false);
    assert.match(prompt, /# 할 일[\s\S]*# 사이트/);
    assert.match(prompt, /결재\(request_approval\)도 올리지 않습니다/, '결재는 러너가 올린다');
    assert.doesNotMatch(prompt, /request_approval로 올린 뒤 바로 끝냅니다/);
  });

  test('브라우저 작업이고, 브라우저가 있고, 자리가 정해졌을 때만 Playwright MCP를 붙인다', () => {
    assert.equal(
      BrowserMcp.for(siteJob(['https://blog.example']), null),
      null,
      '이 러너에 브라우저가 없음',
    );
    assert.equal(
      BrowserMcp.for(browseJob(), 'http://127.0.0.1:9222'),
      null,
      '아직 자리를 받지 않음',
    );
    assert.equal(
      BrowserMcp.for(
        siteJob(['https://blog.example'], '/tmp/s', browseJob('general')),
        'http://127.0.0.1:9222',
      ),
      null,
    );
    assert.equal(BrowserMcp.for(siteJob([]), 'http://127.0.0.1:9222'), null, '출처 없는 사이트 일');
    const browser = BrowserMcp.for(siteJob(['https://blog.example']), 'http://127.0.0.1:9222');
    assert.ok(browser);
    assert.equal(browser.command, process.execPath);
    const at = browser.args.findIndex((a) => /browser-batch-main\.(ts|js)$/.test(a));
    assert.ok(at >= 0, '묶어 보내기 중계가 Playwright MCP를 띄운다');
    assert.match(String(browser.args[at + 1]), /@playwright[/\\]mcp[/\\]cli\.js$/);
    assert.deepEqual(browser.args.slice(at + 2), [
      '--cdp-endpoint',
      'http://127.0.0.1:9222',
      '--allowed-origins',
      'https://blog.example',
      '--output-dir',
      '/tmp/steps',
    ]);
    assert.equal(
      BrowserMcp.for(
        browseJob().withBrowse(new BrowsePlan([], '/tmp/e'), '#'),
        'http://127.0.0.1:9222',
      ),
      null,
      '허용 출처가 없으면 띄우지 않는다',
    );
  });

  test('Claude · Codex 설정: 브라우저 작업에만 playwright를 더한다 (작업 토큰은 moida에만)', () => {
    const browser = BrowserMcp.for(siteJob(['https://blog.example']), 'http://127.0.0.1:9222');
    const plain = JSON.parse(ClaudeCli.mcpConfig('https://c.example/mcp', 'tok'));
    assert.deepEqual(Object.keys(plain.mcpServers), ['moida']);
    const withBrowser = JSON.parse(ClaudeCli.mcpConfig('https://c.example/mcp', 'tok', browser));
    assert.deepEqual(Object.keys(withBrowser.mcpServers), ['moida', 'playwright']);
    assert.equal(withBrowser.mcpServers.playwright.type, 'stdio');
    assert.equal(JSON.stringify(withBrowser.mcpServers.playwright).includes('tok'), false);

    assert.doesNotMatch(CodexCli.configToml('https://c.example/mcp'), /playwright/);
    const toml = CodexCli.configToml('https://c.example/mcp', browser);
    assert.match(
      toml,
      /\[mcp_servers\.playwright\]\ncommand = ".+"\nargs = \[".+cli\.js", "--cdp-endpoint"/,
    );
    assert.match(toml, /shell_tool = false/, '셸은 그대로 꺼져 있다');
    assert.doesNotMatch(
      toml,
      /browser_evaluate|browser_file_upload/,
      'Playwright 도구는 모두 준다 (B5b, 2026-12-06: 스크립트 · 파일 올리기를 풀었다)',
    );
    assert.doesNotMatch(
      CodexCli.configToml(null, browser),
      /playwright/,
      '연결 확인에는 MCP가 없다',
    );
    assert.doesNotMatch(toml, /browser_run/, 'code 모드가 아니면 browser_run은 없다');
  });

  test('관문이 있으면 --allowed-origins 없이 관문으로만 붙고, 관문이 없으면 --allowed-origins (2026-12-03 D7)', () => {
    const gated = BrowserMcp.for(
      browseJob().withBrowse(
        new BrowsePlan(['https://blog.example'], '/tmp/steps', 'http://127.0.0.1:7777'),
        '# 사이트',
      ),
      'http://127.0.0.1:9222',
    );
    assert.ok(gated);
    assert.equal(gated.endpoint, 'http://127.0.0.1:7777');
    assert.equal(gated.args.includes('--allowed-origins'), false);
    const bare = BrowserMcp.for(
      browseJob().withBrowse(new BrowsePlan(['https://blog.example'], '/tmp/steps'), '#'),
      'http://127.0.0.1:9222',
    );
    assert.ok(bare);
    assert.equal(bare.args[bare.args.indexOf('--allowed-origins') + 1], 'https://blog.example');
    const claude = JSON.parse(ClaudeCli.mcpConfig('https://c.example/mcp', 'tok', gated));
    assert.deepEqual(Object.keys(claude.mcpServers), ['moida', 'playwright']);
  });

  test('격리 검사: playwright는 허락한 실행에서만 괜찮다', () => {
    const init = JSON.stringify({
      type: 'system',
      subtype: 'init',
      mcp_servers: [
        { name: 'moida', status: 'connected' },
        { name: 'playwright', status: 'connected' },
      ],
    });
    const usual = new ClaudeStream();
    usual.read(init);
    assert.deepEqual(usual.stray, ['playwright']);
    const browse = new ClaudeStream([ClaudeStream.SERVER, BrowserMcp.SERVER]);
    browse.read(init);
    assert.deepEqual(browse.stray, []);

    const call = JSON.stringify({
      type: 'item.started',
      item: {
        id: 'i1',
        type: 'mcp_tool_call',
        server: 'playwright',
        tool: 'browser_navigate',
        arguments: { url: 'https://blog.example/write' },
      },
    });
    const codexUsual = new CodexStream();
    codexUsual.read(call);
    assert.match(String(codexUsual.breach), /허락하지 않은 MCP 서버: playwright/);
    const codexBrowse = new CodexStream([CodexStream.SERVER, BrowserMcp.SERVER]);
    assert.deepEqual(
      codexBrowse.read(call).map((e) => [e.kind, e.body]),
      [['read', 'browser_navigate https://blog.example/write']],
    );
    assert.equal(codexBrowse.breach, null);
  });

  test('브라우저 작업은 서버 러너(연결 값 파일)이고 브라우저가 있을 때만 받는다', () => {
    const config = (pairing: string | null, browser: string | null) =>
      new RunnerConfig(
        'http://localhost',
        'device',
        {},
        { claude: '/없는', codex: '/없는' },
        '/없는',
        pairing,
        browser,
      );
    const env = { PATH: '' };
    assert.equal(
      RunnerAbility.detect(config('/run/pairing', 'http://127.0.0.1:9222'), env).toArgs().browser,
      true,
    );
    assert.equal(
      RunnerAbility.detect(config(null, 'http://127.0.0.1:9222'), env).toArgs().browser,
      false,
      '내 컴퓨터 러너',
    );
    assert.equal(RunnerAbility.detect(config('/run/pairing', null), env).toArgs().browser, false);
  });
});

describe('브라우저 작업 (실제 Chromium + Playwright MCP)', { skip: TestChromium.skip }, () => {
  let chromium: TestChromium;
  let allowed: Server;
  let other: Server;
  let allowedUrl: string;
  let otherUrl: string;
  let otherHits = 0;
  let work: string;

  const listen = async (server: Server): Promise<string> => {
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  };

  /** AI CLI처럼 작업 폴더에서 MCP를 띄우고 처음 인사까지. roots가 있으면 Claude Code처럼 작업 폴더를 roots로 알린다 */
  const start = async (browser: BrowserMcp, roots: readonly string[] = []): Promise<StdioMcp> => {
    const mcp = new StdioMcp(
      spawn(browser.command, [...browser.args], { cwd: work, stdio: ['pipe', 'pipe', 'ignore'] }),
      roots,
    );
    await mcp.call('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: roots.length > 0 ? { roots: {} } : {},
      clientInfo: { name: 'test', version: '0' },
    });
    mcp.notify('notifications/initialized');
    return mcp;
  };

  before(async () => {
    // 허용된 사이트: /login에 들어오면 로그인한 것처럼 쿠키를 받고, 페이지는 받은 쿠키를 그대로 보여 준다
    allowed = createServer((req, res) =>
      res
        .writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          ...(req.url?.startsWith('/login') ? { 'set-cookie': 'sid=logged-in; Path=/' } : {}),
        })
        .end(
          `<title>허용</title><p id="c">쿠키:${req.headers.cookie ?? ''}</p><input id="t"><input type="file" id="f" aria-label="사진 추가">`,
        ),
    );
    other = createServer((_, res) => {
      otherHits++;
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end('<p>다른 출처</p>');
    });
    allowedUrl = await listen(allowed);
    otherUrl = await listen(other);
    chromium = await TestChromium.start();
  });

  beforeEach(() => {
    work = mkdtempSync(join(tmpdir(), 'moida-browse-'));
  });

  afterEach(() => {
    rmSync(work, { recursive: true, force: true });
  });

  after(async () => {
    await chromium.stop();
    allowed.closeAllConnections();
    other.closeAllConnections();
    allowed.close();
    other.close();
  });

  test('브라우저에 닿는지 묻는다', async () => {
    assert.equal(await BrowserMcp.reachable(chromium.endpoint), true);
    assert.equal(await BrowserMcp.reachable('http://127.0.0.1:1'), false);
    assert.equal(await BrowserMcp.reachable(null), false);
  });

  test('사이트 일: 허용 출처만 열리고, 단계 화면이 쌓이고, MCP가 끝나도 채운 탭이 남는다 (결재된 클릭의 전제)', async () => {
    const steps = join(work, 'steps');
    const browser = BrowserMcp.for(siteJob([allowedUrl], steps), chromium.endpoint);
    assert.ok(browser);
    const mcp = await start(browser);
    let closed = false;
    try {
      await mcp.tool('browser_tabs', { action: 'new' });
      const opened = await mcp.tool('browser_navigate', { url: `${allowedUrl}/write` });
      assert.match(opened, /Page Title: 허용/);
      await mcp.tool('browser_evaluate', {
        function: "() => { document.querySelector('#t').value = '채운 값'; }",
      });
      await mcp.tool('browser_take_screenshot', { type: 'jpeg' });
      assert.ok(
        readdirSync(steps).some((f) => f.endsWith('.jpeg')),
        '단계 화면은 --output-dir에 쌓인다',
      );
      // 다른 출처는 다른 탭에서 (채운 탭은 그대로 둔다)
      await mcp.tool('browser_tabs', { action: 'new' });
      const blocked = await mcp.tool('browser_navigate', { url: `${otherUrl}/` });
      assert.match(blocked, /ERR_BLOCKED_BY_CLIENT/);
      assert.equal(otherHits, 0, '다른 출처 서버에 요청이 가지 않았다');
      // AI CLI가 끝나면 MCP 서버도 끝난다 (신호로 꺼도 같다)
      mcp.close();
      closed = true;
      await pause(1_000);
      const pages = new BrowserPages(chromium.endpoint);
      const tab = (await pages.tabs(AbortSignal.timeout(5_000))).find(
        (t) => t.url === `${allowedUrl}/write`,
      );
      assert.ok(tab, '채운 탭이 남는다');
      const session = await DevToolsSession.open(tab.socket, AbortSignal.timeout(5_000));
      const read = await session.send('Runtime.evaluate', {
        expression: "document.querySelector('#t').value",
        returnByValue: true,
      });
      session.close();
      assert.equal((read.result as { value?: string }).value, '채운 값', '채운 값도 그대로');
    } finally {
      if (!closed) mcp.close();
    }
  });

  test('사이트 일을 관문으로: Playwright MCP가 이 일의 탭만 보고, 탭 열기 · 이동 · 허용 출처는 그대로', async () => {
    const host = new BrowserHost(chromium.endpoint);
    const other = await host.openTab(`${allowedUrl}/someone-else`);
    const gate = await CdpGate.open(host, [await host.openTab('about:blank')], [allowedUrl]);
    const job = siteJob([allowedUrl], join(work, 'steps'));
    const plan = job.browse as BrowsePlan;
    const browser = BrowserMcp.for(
      job.withBrowse(new BrowsePlan(plan.origins, plan.outputDir, gate.url), '# 사이트'),
      chromium.endpoint,
    );
    assert.ok(browser);
    assert.equal(browser.endpoint, gate.url, '서버 브라우저 대신 관문으로 붙는다');
    const mcp = await start(browser);
    try {
      const listed = await mcp.tool('browser_tabs', { action: 'list' });
      assert.doesNotMatch(listed, /someone-else/, '다른 탭은 보이지 않는다');
      const opened = await mcp.tool('browser_navigate', { url: `${allowedUrl}/gated` });
      assert.match(opened, /Page Title: 허용/);
      await mcp.tool('browser_tabs', { action: 'new' });
      const second = await mcp.tool('browser_navigate', { url: `${allowedUrl}/second` });
      assert.match(second, /Page Title: 허용/);
      const blocked = await mcp.tool('browser_navigate', { url: `${otherUrl}/` });
      assert.match(blocked, /ERR_BLOCKED_BY_CLIENT/);
      assert.equal(gate.tabs().length, 2, '이 일의 탭과 이 일이 연 탭');
    } finally {
      mcp.close();
      await gate.close();
      await host.closeTab(other);
      host.close();
    }
  });

  test('묶어 보내기: browser_batch가 동작을 차례로 부르고, 실패한 단계에서 멈추고, 코드 실행 도구는 숨긴다', async () => {
    const browser = BrowserMcp.for(siteJob([allowedUrl], join(work, 'steps')), chromium.endpoint);
    assert.ok(browser);
    const mcp = await start(browser);
    try {
      const list = await mcp.call('tools/list', {});
      const names = ((list.result as { tools: { name: string }[] }).tools ?? []).map((t) => t.name);
      assert.ok(names.includes('browser_batch'));
      assert.ok(names.includes('browser_click'), '다른 도구는 그대로');
      assert.equal(names.includes('browser_run_code_unsafe'), false);
      const hidden = await mcp.call('tools/call', {
        name: 'browser_run_code_unsafe',
        arguments: { code: 'async () => 1' },
      });
      assert.equal((hidden.result as { isError: boolean }).isError, true);
      await mcp.tool('browser_tabs', { action: 'new' });
      const done = await mcp.call('tools/call', {
        name: 'browser_batch',
        arguments: {
          steps: [
            { tool: 'browser_navigate', args: { url: `${allowedUrl}/batch` } },
            { tool: 'browser_type', args: { target: '#t', text: '묶음 값' } },
            { tool: 'browser_press_key', args: { key: 'Tab' } },
          ],
        },
      });
      const ok = done.result as { isError: boolean; content: { text?: string }[] };
      assert.equal(ok.isError, false);
      assert.match(
        ok.content[0]?.text ?? '',
        /1\. browser_navigate 완료\n2\. browser_type 완료\n3\. browser_press_key 완료/,
      );
      const value = await mcp.tool('browser_evaluate', {
        function: "() => document.querySelector('#t').value",
      });
      assert.match(value, /묶음 값/);
      const stopped = await mcp.call('tools/call', {
        name: 'browser_batch',
        arguments: {
          steps: [
            { tool: 'browser_navigate', args: { url: `${otherUrl}/` } },
            { tool: 'browser_type', args: { target: '#t', text: '안 감' } },
          ],
        },
      });
      const bad = stopped.result as { isError: boolean; content: { text?: string }[] };
      assert.equal(bad.isError, true);
      assert.match(
        bad.content[0]?.text ?? '',
        /1\. browser_navigate 실패 — 남은 1단계는 실행하지 않았어요/,
      );
      assert.equal(otherHits, 0, '관문 · 허용 출처는 묶음에서도 그대로');
      const refused = await mcp.call('tools/call', {
        name: 'browser_batch',
        arguments: { steps: [{ tool: 'browser_evaluate', args: { function: '() => 1' } }] },
      });
      assert.match(JSON.stringify(refused.result), /묶음에 넣을 수 없는 도구/);
    } finally {
      mcp.close();
    }
  });

  test('파일 올리기 (B5b): 작업 폴더의 사진은 파일 칸에 들어가고, 작업 폴더 밖의 파일은 Playwright가 거절한다', async () => {
    const host = new BrowserHost(chromium.endpoint);
    const gate = await CdpGate.open(host, [await host.openTab('about:blank')], [allowedUrl]);
    const job = siteJob([allowedUrl], join(work, 'steps'));
    const plan = job.browse as BrowsePlan;
    const browser = BrowserMcp.for(
      job.withBrowse(new BrowsePlan(plan.origins, plan.outputDir, gate.url), '#'),
      chromium.endpoint,
    );
    assert.ok(browser);
    mkdirSync(join(work, 'photos'));
    writeFileSync(join(work, 'photos', 'photo-1.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    const outside = mkdtempSync(join(tmpdir(), 'moida-outside-'));
    writeFileSync(join(outside, 'secret.txt'), '작업 폴더 밖');
    const mcp = await start(browser, [work]);
    try {
      const page = await mcp.tool('browser_navigate', { url: `${allowedUrl}/upload` });
      // 스냅샷은 단계 화면 폴더에 파일로 남는다 (답에는 그 경로만)
      const file = /\[Snapshot\]\((.+?\.yml)\)/.exec(page)?.[1] ?? '';
      const snapshot = readFileSync(join(work, file), 'utf8');
      const ref = /button "사진 추가" \[ref=(e\d+)\]/.exec(snapshot)?.[1];
      assert.ok(ref, snapshot);
      const choose = () => mcp.tool('browser_click', { element: '사진 추가', target: ref });
      await choose();
      const put = await mcp.tool('browser_file_upload', { paths: ['photos/photo-1.png'] });
      assert.doesNotMatch(put, /denied|Error/, put);
      const names = async () => {
        const tabs = await new BrowserPages(chromium.endpoint).tabs(AbortSignal.timeout(5_000));
        const tab = tabs.find((t) => t.url === `${allowedUrl}/upload`);
        assert.ok(tab);
        const session = await DevToolsSession.open(tab.socket, AbortSignal.timeout(5_000));
        const read = await session.send('Runtime.evaluate', {
          expression: "[...document.querySelector('#f').files].map((f) => f.name).join(',')",
          returnByValue: true,
        });
        session.close();
        return (read.result as { value?: string }).value;
      };
      assert.equal(await names(), 'photo-1.png', '작업 폴더의 사진이 들어갔다');
      await choose();
      const refused = await mcp.tool('browser_file_upload', {
        paths: [join(outside, 'secret.txt')],
      });
      assert.match(refused, /outside allowed roots/, '작업 폴더 밖은 거절한다');
      assert.equal(await names(), 'photo-1.png', '밖의 파일은 들어가지 않았다');
    } finally {
      mcp.close();
      await gate.close();
      host.close();
      rmSync(outside, { recursive: true, force: true });
    }
  });

  test('사이트 일: 관문이 바깥 가로채기를 걸어 Playwright MCP는 --allowed-origins 없이도 허용 출처만 연다', async () => {
    const host = new BrowserHost(chromium.endpoint);
    const gate = await CdpGate.open(host, [await host.openTab('about:blank')], [allowedUrl]);
    const job = siteJob([allowedUrl], join(work, 'steps'));
    const plan = job.browse as BrowsePlan;
    const browser = BrowserMcp.for(
      job.withBrowse(new BrowsePlan(plan.origins, plan.outputDir, gate.url), '#'),
      chromium.endpoint,
    );
    assert.ok(browser);
    assert.equal(browser.args.includes('--allowed-origins'), false);
    const mcp = await start(browser);
    try {
      const opened = await mcp.tool('browser_navigate', { url: `${allowedUrl}/coded` });
      assert.match(opened, /Page Title: 허용/);
      const blocked = await mcp.tool('browser_navigate', { url: `${otherUrl}/` });
      assert.match(blocked, /ERR_BLOCKED_BY_CLIENT/);
    } finally {
      mcp.close();
      await gate.close();
      host.close();
    }
  });
});

/** 시험용 MCP 클라이언트 (줄마다 JSON-RPC 하나). 서버가 roots를 물으면 받은 폴더로 답한다 */
class StdioMcp {
  private next = 1;
  private readonly waiting = new Map<number, (reply: Record<string, unknown>) => void>();

  constructor(
    private readonly child: ChildProcess,
    roots: readonly string[] = [],
  ) {
    createInterface({ input: child.stdout as NodeJS.ReadableStream }).on('line', (line) => {
      const reply = JSON.parse(line) as Record<string, unknown>;
      if (reply.method === 'roots/list') {
        const result = { roots: roots.map((r) => ({ uri: pathToFileURL(r).href })) };
        child.stdin?.write(`${JSON.stringify({ jsonrpc: '2.0', id: reply.id, result })}\n`);
      } else if (typeof reply.id === 'number') this.waiting.get(reply.id)?.(reply);
    });
  }

  call(method: string, params: object): Promise<Record<string, unknown>> {
    const id = this.next++;
    return new Promise((done) => {
      this.waiting.set(id, done);
      this.child.stdin?.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  }

  notify(method: string): void {
    this.child.stdin?.write(`${JSON.stringify({ jsonrpc: '2.0', method })}\n`);
  }

  /** 도구를 부르고 답의 글만 모은다 */
  async tool(name: string, args: object): Promise<string> {
    const reply = await this.call('tools/call', { name, arguments: args });
    const content = (reply.result as { content?: { text?: string }[] } | undefined)?.content ?? [];
    return content.map((c) => c.text ?? '').join('\n');
  }

  close(): void {
    this.child.kill();
  }
}
