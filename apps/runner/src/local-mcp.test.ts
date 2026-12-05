import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ClaudeCli } from './claude-cli';
import { ExternalMcp } from './external-mcp';
import { Json } from './json';
import { LocalMcp } from './local-mcp';
import { ProbeFailed } from './mcp-probe';
import { StdioProbe } from './stdio-probe';

// 로컬(npm) MCP 커넥터 (검색 S8 (a)): 모양 거르기 · CLI 설정 · stdio 확인. npm · 네트워크 없이 가짜 MCP 프로세스로

const LOCAL = {
  name: 'files',
  url: '',
  headers: {},
  local: {
    package: '@scope/files-mcp@1.2.3',
    args: ['--root', '/tmp'],
    env: { FILES_TOKEN: 'sec-ret-123' },
    integrity: `sha512-${'A'.repeat(40)}`,
  },
};

/** 줄 JSON-RPC로 initialize · tools/list에 답하는 가짜 MCP 서버 */
const FAKE = `
const rl = require('node:readline').createInterface({ input: process.stdin });
rl.on('line', (line) => {
  const m = JSON.parse(line);
  if (m.id === undefined) return;
  const result = m.method === 'initialize'
    ? { protocolVersion: '2025-06-18', capabilities: {}, serverInfo: { name: 'fake', version: '1' } }
    : { tools: [{ name: 'read', description: process.env.FILES_TOKEN ? '파일 읽기' : '' }, { nope: 1 }] };
  process.stdout.write('log line\\n' + JSON.stringify({ jsonrpc: '2.0', id: m.id, result }) + '\\n');
});`;

describe('LocalMcp', () => {
  test('모양이 맞으면 붙이고, 값은 지울 값이 된다', () => {
    const [tool] = ExternalMcp.list([Json.of(LOCAL)]);
    assert.ok(tool?.local);
    assert.equal(tool.local.pkg, '@scope/files-mcp@1.2.3');
    assert.deepEqual(tool.secrets, ['sec-ret-123']);
    assert.deepEqual(tool.local.argv.slice(2), [
      '@scope/files-mcp@1.2.3',
      LOCAL.local.integrity,
      '--root',
      '/tmp',
    ]);
  });

  test('범위 버전 · 주소가 있는 로컬 · 이상한 환경 변수는 붙이지 않는다', () => {
    const bad = [
      { ...LOCAL, local: { ...LOCAL.local, package: 'files-mcp@^1.2.0' } },
      { ...LOCAL, url: 'https://x.example.com/mcp' },
      { ...LOCAL, local: { ...LOCAL.local, env: { 'bad name': 'x' } } },
      { ...LOCAL, local: { ...LOCAL.local, args: ['a\nb'] } },
    ];
    assert.deepEqual(ExternalMcp.list(bad.map((b) => Json.of(b))), []);
  });

  test('integrity가 아직 없으면 실행기에 -를 넘긴다', () => {
    const local = LocalMcp.of(Json.of({ ...LOCAL.local, integrity: '' }));
    assert.equal(local?.argv[3], '-');
  });

  test('Claude의 MCP 설정은 stdio로, 환경 변수는 그 서버에만', () => {
    const tools = ExternalMcp.list([Json.of(LOCAL)]);
    const config = JSON.parse(ClaudeCli.mcpConfig('https://blog/mcp', 'run', null, tools));
    const server = config.mcpServers['x-files'];
    assert.equal(server.type, 'stdio');
    assert.equal(server.command, 'node');
    assert.deepEqual(server.env, { FILES_TOKEN: 'sec-ret-123' });
  });
});

describe('StdioProbe', () => {
  test('줄 JSON-RPC로 도구 목록을 받는다 (환경 변수가 그 프로세스에 간다)', async () => {
    const local = { command: process.execPath, argv: ['-e', FAKE], env: { FILES_TOKEN: 'x' } };
    const tools = await new StdioProbe().tools(local, new AbortController().signal);
    assert.deepEqual(tools, [{ name: 'read', description: '파일 읽기' }]);
  });

  test('답 없이 끝나면 까닭을 남긴다', async () => {
    const local = { command: process.execPath, argv: ['-e', 'process.exit(1)'], env: {} };
    await assert.rejects(
      new StdioProbe().tools(local, new AbortController().signal),
      (e) => e instanceof ProbeFailed && /끝났어요/.test(e.message),
    );
  });
});
