import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ClaudeCli } from './claude-cli';
import { CodexCli } from './codex-cli';
import { DevtoolsMcp } from './devtools-mcp';
import type { Job } from './job';

// Chrome DevTools MCP (Moida 2 S3): 칸의 일에서 패키지 경로를 적었을 때만, 로그인 없는 빈 브라우저로

const job = (sandboxed: boolean, runToken: string | null = 'run') =>
  ({ sandboxed, runToken }) as unknown as Job;
const ENV = { MOIDA_DEVTOOLS_MCP: '/opt/devtools/build/src/index.js' };

describe('DevtoolsMcp', () => {
  test('칸의 일 · 작업 토큰 · 경로가 다 있을 때만 켜진다', () => {
    assert.equal(DevtoolsMcp.for(job(true), {}), null, '경로가 없으면 끔');
    assert.equal(
      DevtoolsMcp.for(job(false), ENV),
      null,
      '칸 밖의 일은 끔 (로그인 브라우저에 붙지 않는다)',
    );
    assert.equal(DevtoolsMcp.for(job(true, null), ENV), null);
    const on = DevtoolsMcp.for(job(true), ENV);
    assert.deepEqual(on?.args, [ENV.MOIDA_DEVTOOLS_MCP, '--headless', '--isolated']);
  });

  test('Claude · Codex의 MCP 설정에 devtools 서버가 더해진다', () => {
    const on = DevtoolsMcp.for(job(true), ENV);
    const claude = JSON.parse(ClaudeCli.mcpConfig('http://s/mcp', 'tok', null, [], on));
    assert.deepEqual(claude.mcpServers.devtools.args, on?.args);
    const toml = CodexCli.configToml('http://s/mcp', null, true, undefined, [], on);
    assert.match(
      toml,
      /\[mcp_servers\.devtools\]\ncommand = .+\nargs = \[".+index\.js", "--headless", "--isolated"\]/,
    );
    assert.doesNotMatch(CodexCli.configToml('http://s/mcp', null, true), /devtools/);
  });
});
