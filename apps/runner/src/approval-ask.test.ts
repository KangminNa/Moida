import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { ApprovalAsk } from './approval-ask';
import { Redactor } from './redactor';

// 작업 토큰은 임대가 끝나거나 다른 실행이 맡으면 죽는다. 그 401이 러너 전체를 멈추면 함께 돌던 다른 일도 끊긴다 (2026-12-24)

test('작업 토큰이 죽었으면 그 실행만 조용히 끝난다. 러너가 멈추지 않는다', async (t) => {
  const seen: (string | undefined)[] = [];
  const server = createServer((req, res) => {
    seen.push(req.headers.authorization);
    res.writeHead(401).end();
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  const { port } = server.address() as AddressInfo;
  const ending = await ApprovalAsk.raise(
    `http://127.0.0.1:${port}/mcp`,
    'moida_run_x',
    {
      requestId: 'r',
      action: 'browser.site.login',
      targetKind: 'browser_site',
      targetId: 't',
      targetVersion: 1,
      note: '',
    },
    new Redactor([]),
  );
  assert.deepEqual(seen, ['Bearer moida_run_x']);
  assert.equal(ending?.over, true);
  assert.deepEqual([ending?.releaseReason, ending?.result], [null, null]);
});
