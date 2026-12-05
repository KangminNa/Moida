import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { BrowsePlan, BrowserMcp } from './browser-mcp';
import { CdpFilter, GateScope } from './cdp-filter';
import { HeaderScrub } from './cdp-scrub';
import { ClaudeCli } from './claude-cli';
import { CodexCli } from './codex-cli';
import { DevtoolsMcp } from './devtools-mcp';
import { GeminiCli } from './gemini-cli';
import { Job } from './job';
import { Json } from './json';

// 로그인된 사이트 일의 바깥 길 (D5, 2026-12-03)과 관문에 붙는 DevTools MCP (docs/운영.md 8.3).
//   사이트 일: AI CLI의 내장 웹 검색 · 바깥 MCP 도구 · 바깥 주소를 여는 Moida 도구(read_url · browser_read)가 없다.
//   둘러보기: 로그인이 없으니 그대로 (공개 조사는 이 길로).
//   DevTools MCP는 그 일의 관문에만 붙고, 조작 도구는 막고, 네트워크 사건의 쿠키 · 인증 머리글은 관문이 가린다.

const ENV = { MOIDA_DEVTOOLS_MCP: '/opt/devtools/build/src/index.js' };
const GATE = 'http://127.0.0.1:7777';

const browseJob = () =>
  Job.from(
    Json.of({
      task: { id: 't1', kind: 'browse', title: '사이트 일', payload: {} },
      instruction: '글을 채워 주세요',
      agent: { name: '브라우저 에이전트', role: '', tool: 'claude' },
      run_token: 'run-token',
    }),
  );
const site = (gate: string | null = GATE) =>
  browseJob().withBrowse(new BrowsePlan(['https://blog.example'], '/tmp/steps', null, gate), '#');
const explore = () =>
  browseJob().withBrowse(new BrowsePlan([], '/tmp/steps', 'http://127.0.0.1:4567'), '#');

describe('로그인된 사이트 일의 바깥 길 (D5)', () => {
  test('사이트 일은 로그인된 일, 둘러보기는 아니다', () => {
    assert.equal(BrowserMcp.for(site(), 'http://127.0.0.1:9222')?.loggedIn, true);
    assert.equal(
      BrowserMcp.for(site(null), 'http://127.0.0.1:9222')?.loggedIn,
      true,
      '관문 없이도',
    );
    assert.equal(BrowserMcp.for(explore(), 'http://127.0.0.1:9222')?.loggedIn, false);
  });

  test('Claude: 사이트 일에는 WebSearch가 없고 바깥 주소를 여는 Moida 도구를 막는다', async () => {
    const cli = new ClaudeCli(
      'claude',
      'oauth',
      'http://s/mcp',
      '/skills',
      'http://127.0.0.1:9222',
    );
    const workspace = await cli.open(site());
    try {
      const args = cli.args(workspace);
      assert.equal(args.includes('WebSearch'), false, '내장 웹 검색 없음');
      const blocked = args.slice(args.indexOf('--disallowedTools'));
      for (const name of BrowserMcp.CLOSED_MOIDA_TOOLS)
        assert.ok(blocked.includes(`mcp__moida__${name}`), name);
    } finally {
      await workspace.remove();
    }
    const open = new ClaudeCli(
      'claude',
      'oauth',
      'http://s/mcp',
      '/skills',
      'http://127.0.0.1:9222',
    );
    const roaming = await open.open(explore());
    try {
      const args = open.args(roaming);
      assert.ok(args.includes('WebSearch'), '둘러보기는 그대로');
      assert.equal(args.includes('mcp__moida__read_url'), false);
    } finally {
      await roaming.remove();
    }
  });

  test('Codex · Gemini: 사이트 일이면 Moida 서버의 바깥 길 도구를 끈다', () => {
    const browser = BrowserMcp.for(site(), 'http://127.0.0.1:9222');
    const toml = CodexCli.configToml('http://s/mcp', browser);
    assert.match(
      toml,
      /\[mcp_servers\.moida\]\nurl = .+\nbearer_token_env_var = .+\ndisabled_tools = \["read_url", "browser_read"\]/,
    );
    const roaming = CodexCli.configToml(
      'http://s/mcp',
      BrowserMcp.for(explore(), 'http://127.0.0.1:9222'),
    );
    assert.doesNotMatch(roaming, /"read_url"/);
    assert.match(toml, /web_search = "disabled"/, '로그인된 사이트 일은 내장 검색도 끈다');
    assert.match(roaming, /web_search = "live"/, '둘러보기는 내장 검색을 쓴다');
    const gemini = GeminiCli.settings('http://s/mcp', browser) as {
      mcpServers: { moida: { excludeTools?: string[] } };
      tools: { exclude: string[] };
    };
    assert.deepEqual(gemini.mcpServers.moida.excludeTools, [...BrowserMcp.CLOSED_MOIDA_TOOLS]);
    assert.ok(gemini.tools.exclude.includes('google_web_search'), '내장 검색도 끈다');
  });
});

describe('관문에 붙는 DevTools MCP', () => {
  test('관문이 열린 사이트 일에만 붙고, 조작 도구는 막는다', () => {
    assert.equal(DevtoolsMcp.for(site(null), ENV), null, '관문이 없으면 붙지 않는다');
    assert.equal(DevtoolsMcp.for(explore(), ENV), null, '둘러보기에는 붙지 않는다');
    const on = DevtoolsMcp.for(site(), ENV);
    assert.deepEqual(on?.args, [ENV.MOIDA_DEVTOOLS_MCP, '--browser-url', GATE]);
    assert.ok(on?.blocked.includes('evaluate_script'));
    assert.ok(on?.blocked.includes('click'), '조작은 Playwright MCP 하나로');
    const toml = CodexCli.configToml('http://s/mcp', null, false, undefined, [], on);
    assert.match(toml, /\[mcp_servers\.devtools\]\n.+\n.+\ndisabled_tools = \["click"/);
  });

  test('Claude: 관문의 DevTools 조작 도구를 --disallowedTools로 막는다', async () => {
    const cli = new ClaudeCli(
      'claude',
      'oauth',
      'http://s/mcp',
      '/skills',
      'http://127.0.0.1:9222',
    );
    const before = process.env.MOIDA_DEVTOOLS_MCP;
    process.env.MOIDA_DEVTOOLS_MCP = ENV.MOIDA_DEVTOOLS_MCP;
    const workspace = await cli.open(site()).finally(() => {
      if (before === undefined) delete process.env.MOIDA_DEVTOOLS_MCP;
      else process.env.MOIDA_DEVTOOLS_MCP = before;
    });
    try {
      const args = cli.args(workspace);
      assert.ok(args.includes('mcp__devtools__*'));
      assert.ok(args.includes('mcp__devtools__evaluate_script'));
    } finally {
      await workspace.remove();
    }
  });
});

describe('관문이 네트워크 사건의 로그인 값을 가린다', () => {
  const event = {
    method: 'Network.requestWillBeSentExtraInfo',
    sessionId: 'S1',
    params: {
      requestId: '1',
      headers: { Cookie: 'sid=secret', Accept: 'text/html', authorization: 'Bearer t' },
      associatedCookies: [{ cookie: { name: 'sid', value: 'secret' } }],
    },
  };

  test('쿠키 · 인증 머리글 값을 가리고 쿠키 목록 · 머리글 원문을 뺀다', () => {
    const out = JSON.parse(HeaderScrub.scrub(JSON.stringify(event)));
    assert.deepEqual(out.params.headers, {
      Cookie: HeaderScrub.MASK,
      Accept: 'text/html',
      authorization: HeaderScrub.MASK,
    });
    assert.equal(out.params.associatedCookies, undefined);
    const response = {
      method: 'Network.responseReceived',
      params: { response: { headers: { 'set-cookie': 'a=b' }, headersText: 'x' } },
    };
    const scrubbed = JSON.parse(HeaderScrub.scrub(JSON.stringify(response)));
    assert.equal(scrubbed.params.response.headers['set-cookie'], HeaderScrub.MASK);
    assert.equal(scrubbed.params.response.headersText, undefined);
    const plain = JSON.stringify({ method: 'Network.dataReceived', params: { requestId: '1' } });
    assert.equal(HeaderScrub.scrub(plain), plain, '가릴 것이 없으면 같은 글');
  });

  test('관문의 허락한 탭 세션에서 오는 네트워크 사건은 가려서 내려 보낸다', () => {
    const filter = new CdpFilter(new GateScope(['T1']));
    filter.fromClient(
      JSON.stringify({ id: 1, method: 'Target.attachToTarget', params: { targetId: 'T1' } }),
    );
    filter.fromUpstream(JSON.stringify({ id: 1, result: { sessionId: 'S1' } }));
    const relay = filter.fromUpstream(JSON.stringify(event));
    assert.equal(relay.down.length, 1);
    assert.doesNotMatch(relay.down[0] ?? '', /secret/);
    const other = filter.fromUpstream(
      JSON.stringify({ method: 'Page.loadEventFired', sessionId: 'S1', params: {} }),
    );
    assert.equal(JSON.parse(other.down[0] ?? '{}').method, 'Page.loadEventFired');
  });
});
