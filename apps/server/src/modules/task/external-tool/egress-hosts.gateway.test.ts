import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { EgressHostsGateway } from './egress-hosts.gateway';

describe('MCP 자동 허용 파일 (EgressHostsGateway, 2026-12-12)', () => {
  test('설정이 없으면 쓰지 않는다', async () => {
    assert.equal(await new EgressHostsGateway(null).publish(['mcp.notion.com']), false);
  });

  test('바뀔 때만 쓰고, 한 줄에 호스트 하나, 남이 읽을 수 있게', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'egress-hosts-'));
    try {
      const file = join(dir, 'sub', 'hosts.txt');
      const gateway = new EgressHostsGateway(file);
      assert.equal(await gateway.publish(['api.githubcopilot.com', 'mcp.notion.com']), true);
      assert.equal(await gateway.publish(['api.githubcopilot.com', 'mcp.notion.com']), false);
      const text = await readFile(file, 'utf8');
      assert.deepEqual(
        text.split('\n').filter((l) => l !== '' && !l.startsWith('#')),
        ['api.githubcopilot.com', 'mcp.notion.com'],
      );
      assert.equal((await stat(file)).mode & 0o777, 0o644);
      assert.equal(await gateway.publish([]), true);
      assert.equal((await readFile(file, 'utf8')).includes('mcp.notion.com'), false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
