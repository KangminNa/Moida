import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ClaudeCli } from './claude-cli';
import { CodexCli } from './codex-cli';
import { ExternalMcp } from './external-mcp';
import { GeminiCli } from './gemini-cli';
import { Job } from './job';
import { Json } from './json';
import { McpProbe } from './mcp-probe';

// 커넥터의 지우는 도구 끄기 (2026-12-13, 원칙 7: 삭제는 사람). 연결 확인은 destructiveHint를 싣고,
// 서버가 next_jobs의 tools[].blocked로 돌려주면 엔진마다 CLI 설정으로 끈다

const CAL = {
  name: 'cal',
  title: 'Google 캘린더',
  url: 'https://calendarmcp.googleapis.com/mcp/v1',
  headers: { Authorization: 'Bearer tok-123' },
  catalog: ['list_events — 일정 목록'],
  blocked: ['delete_event', 'bad name!'],
};

describe('지우는 도구 (연결 확인)', () => {
  test('destructiveHint가 true인 도구만 표시한다', () => {
    const tools = McpProbe.toolsOf([
      { name: 'list_events', annotations: { readOnlyHint: true, destructiveHint: false } },
      { name: 'delete_event', description: '지우기', annotations: { destructiveHint: true } },
      { name: 'create_event', annotations: { destructiveHint: 'true' } },
      { name: 'update_event' },
    ]);
    assert.deepEqual(tools, [
      { name: 'list_events', description: '' },
      { name: 'delete_event', description: '지우기', destructive: true },
      { name: 'create_event', description: '' },
      { name: 'update_event', description: '' },
    ]);
  });

  test('next_jobs의 blocked는 이름이 맞는 것만 받는다', () => {
    const [tool] = ExternalMcp.list([Json.of(CAL)]);
    assert.deepEqual(tool?.blocked, ['delete_event']);
    const [old] = ExternalMcp.list([Json.of({ ...CAL, blocked: undefined })]);
    assert.deepEqual(old?.blocked, [], '옛 서버면 비어 있다');
  });
});

test('이 서버가 이어 주는 MCP(relay)만 http 주소도 받는다', () => {
  const url = 'http://192.168.0.10:4000/mcp/x/cal';
  assert.equal(ExternalMcp.list([Json.of({ ...CAL, url, relay: true })])[0]?.url, url);
  assert.deepEqual(ExternalMcp.list([Json.of({ ...CAL, url })]), []);
  assert.deepEqual(ExternalMcp.list([Json.of({ ...CAL, url: 'file:///x', relay: true })]), []);
});

describe('엔진마다 끄기', () => {
  const tools = ExternalMcp.list([Json.of(CAL)]);

  test('Claude: --disallowedTools에 mcp__x-cal__delete_event', async () => {
    const job = Job.from(
      Json.of({
        task: { id: 't1', kind: 'general', title: '일정', payload: {} },
        instruction: '다음 주 일정을 정리해요',
        agent: { name: '기획자', role: '', tool: 'claude' },
        run_token: 'run-token',
        tools: [CAL],
      }),
    );
    const cli = new ClaudeCli('claude', 'oauth', 'http://s/mcp', '/skills');
    const workspace = await cli.open(job);
    try {
      const args = cli.args(workspace);
      assert.ok(args.includes('mcp__x-cal__*'), '커넥터는 붙는다');
      const blocked = args.slice(args.indexOf('--disallowedTools'));
      assert.ok(blocked.includes('mcp__x-cal__delete_event'));
    } finally {
      await workspace.remove();
    }
  });

  test('Codex: 그 서버의 disabled_tools', () => {
    const toml = CodexCli.configToml('http://s/mcp', null, false, undefined, tools);
    assert.match(toml, /\[mcp_servers\.x-cal\]\n[^[]*disabled_tools = \["delete_event"\]/);
  });

  test('Gemini: 그 서버의 excludeTools', () => {
    const settings = GeminiCli.settings('http://s/mcp', null, false, tools) as {
      mcpServers: Record<string, { excludeTools?: string[] }>;
    };
    assert.deepEqual(settings.mcpServers['x-cal']?.excludeTools, ['delete_event']);
  });

  test('막을 도구가 없으면 설정을 더하지 않는다', () => {
    const plain = ExternalMcp.list([Json.of({ ...CAL, blocked: [] })]);
    const toml = CodexCli.configToml('http://s/mcp', null, false, undefined, plain);
    assert.equal(toml.includes('disabled_tools'), false);
    const settings = GeminiCli.settings('http://s/mcp', null, false, plain) as {
      mcpServers: Record<string, object>;
    };
    assert.equal('excludeTools' in (settings.mcpServers['x-cal'] ?? {}), false);
  });
});
