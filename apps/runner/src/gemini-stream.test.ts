import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GeminiCli } from './gemini-cli';
import { GeminiStream } from './gemini-stream';
import { RunEvent } from './progress';

// Gemini CLI stream-json의 줄 모양은 @google/gemini-cli 0.71.1 묶음 코드의 StreamJsonFormatter로 맞춘 예시다
const line = (o: object) => JSON.stringify(o);

test('답 조각을 이어 붙이고, 도구 · 결과 · 토큰을 읽는다', () => {
  const stream = new GeminiStream();
  const events = [
    line({ type: 'init', session_id: 's-1', model: 'gemini-2.5-pro' }),
    line({ type: 'message', role: 'user', content: '지시' }),
    line({ type: 'message', role: 'assistant', content: '찾아', delta: true }),
    line({ type: 'message', role: 'assistant', content: '볼게요', delta: true }),
    line({
      type: 'tool_use',
      tool_name: 'mcp_moida_get_wiki',
      tool_id: 't1',
      parameters: { wiki_id: 'w1' },
    }),
    line({ type: 'tool_result', tool_id: 't1', status: 'success', output: '본문' }),
    line({
      type: 'tool_use',
      tool_name: 'read_file',
      tool_id: 't2',
      parameters: { file_path: 'a.md' },
    }),
    line({
      type: 'tool_result',
      tool_id: 't2',
      status: 'error',
      error: { type: 'X', message: '없는 파일' },
    }),
    line({ type: 'message', role: 'assistant', content: '끝났어요', delta: true }),
    line({
      type: 'result',
      status: 'success',
      stats: { input_tokens: 100, output_tokens: 20, cached: 30 },
    }),
  ].flatMap((l) => stream.read(l));
  assert.deepEqual(
    events.map((e) => [e.kind, e.body]),
    [
      [RunEvent.WRITE, 'get_wiki w1'],
      [RunEvent.READ, 'read_file a.md'],
      [RunEvent.ERROR, '없는 파일'],
      [RunEvent.RESULT, '끝났어요'],
    ],
  );
  assert.equal(events.at(-1)?.tokens, 90);
  assert.equal(stream.finalText, '끝났어요');
  assert.equal(stream.sessionId, 's-1');
  assert.equal(stream.model, 'gemini-2.5-pro');
  assert.equal(stream.failure, null);
  assert.equal(stream.breach, null);
});

test('허락하지 않은 MCP 서버 · 꺼 둔 셸 · web_fetch는 격리가 깨진 것', () => {
  const other = new GeminiStream();
  other.read(line({ type: 'tool_use', tool_name: 'mcp_evil_run', tool_id: 'a', parameters: {} }));
  assert.match(other.breach ?? '', /허락하지 않은 MCP 도구: mcp_evil_run/);
  const shell = new GeminiStream();
  shell.read(
    line({
      type: 'tool_use',
      tool_name: 'run_shell_command',
      tool_id: 'b',
      parameters: { command: 'ls' },
    }),
  );
  assert.match(shell.breach ?? '', /셸이 열려 있어요/);
  const fetch = new GeminiStream();
  fetch.read(line({ type: 'tool_use', tool_name: 'web_fetch', tool_id: 'c', parameters: {} }));
  assert.match(fetch.breach ?? '', /꺼 둔 도구/);
  const room = new GeminiStream([GeminiStream.SERVER], true);
  const ran = room.read(
    line({
      type: 'tool_use',
      tool_name: 'run_shell_command',
      tool_id: 'd',
      parameters: { command: 'npm test' },
    }),
  );
  assert.equal(room.breach, null);
  assert.equal(ran[0]?.body, '셸 npm test');
});

test('커넥터 부름과 실패를 세고, 실패한 끝은 이유를 남긴다', () => {
  const stream = new GeminiStream([GeminiStream.SERVER, 'x-notion']);
  stream.read(
    line({
      type: 'tool_use',
      tool_name: 'mcp_x-notion_search',
      tool_id: 'n1',
      parameters: { query: 'q' },
    }),
  );
  stream.read(
    line({ type: 'tool_result', tool_id: 'n1', status: 'error', error: { message: '권한 없음' } }),
  );
  stream.read(
    line({
      type: 'result',
      status: 'error',
      error: { type: 'Auth', message: '키가 틀렸어요' },
      stats: {},
    }),
  );
  assert.equal(stream.connectorCalls.length, 1);
  assert.equal(stream.failure, '키가 틀렸어요');
});

test('같은 부름이 같은 결과를 되풀이하면 맴돈다 (LoopWatch)', () => {
  const stream = new GeminiStream();
  for (let i = 0; i < 4; i++) {
    stream.read(
      line({
        type: 'tool_use',
        tool_name: 'read_file',
        tool_id: `r${i}`,
        parameters: { file_path: 'a' },
      }),
    );
    stream.read(line({ type: 'tool_result', tool_id: `r${i}`, status: 'success', output: '같음' }));
  }
  assert.match(stream.stuck ?? '', /맴돌아 멈췄어요/);
});

test('설정: moida MCP는 환경 변수 이름으로 토큰을 받고, 셸 · web_fetch를 끈다 (칸의 일은 셸만 연다)', () => {
  const settings = GeminiCli.settings('https://moida.test/mcp') as {
    mcpServers: Record<string, { httpUrl: string; headers: Record<string, string> }>;
    tools: { exclude: string[] };
  };
  assert.equal(settings.mcpServers.moida?.httpUrl, 'https://moida.test/mcp');
  assert.equal(settings.mcpServers.moida?.headers.Authorization, 'Bearer $MOIDA_RUN_TOKEN');
  assert.deepEqual(settings.tools.exclude, ['run_shell_command', 'web_fetch']);
  const room = GeminiCli.settings('https://moida.test/mcp', null, true) as {
    tools: { exclude: string[] };
  };
  assert.deepEqual(room.tools.exclude, ['web_fetch']);
  const served = GeminiCli.settings('https://moida.test/mcp', null, false, [], true) as {
    tools: { exclude: string[] };
  };
  assert.deepEqual(
    served.tools.exclude,
    ['run_shell_command', 'web_fetch', 'google_web_search'],
    '서버의 web_search가 있으면 내장 검색도 끈다 (Moida 2 찾기)',
  );
  const test = GeminiCli.settings(null) as { mcpServers: object };
  assert.deepEqual(test.mcpServers, {});
});
