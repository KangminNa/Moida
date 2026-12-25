import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { RuleViolation } from '../../platform';
import { ApprovalForbidden } from './approval-forbidden.policy';
import { ModaApprove } from './moda-approve.policy';

// 자동 모드의 붙이기 (2026-12-14): 추천 MCP 주소 · 키 없는 읽기 API만. 금지 동작은 승인 요청부터 막힌다
describe('ModaApprove.autoCovers', () => {
  test('MCP 붙이기: 추천 목록과 주소가 같을 때만', () => {
    assert.equal(
      ModaApprove.autoCovers('task.tool.plug', null, 'https://mcp.notion.com/mcp'),
      true,
    );
    assert.equal(ModaApprove.autoCovers('task.tool.plug', null, 'https://evil.example/mcp'), false);
    assert.equal(ModaApprove.autoCovers('task.tool.plug', null, null), false);
  });

  test('API 붙이기: 모든 동작이 읽기이고 키 · OAuth가 없을 때만', () => {
    const read = { keys: [], oauth: null, operations: [{ effect: 'read', method: 'GET' }] };
    assert.equal(ModaApprove.autoCovers('task.api.plug', read, null), true);
    assert.equal(
      ModaApprove.autoCovers('task.api.plug', { ...read, keys: ['x-key'] }, null),
      false,
    );
    assert.equal(
      ModaApprove.autoCovers(
        'task.api.plug',
        { ...read, oauth: { server: null, scopes: [] } },
        null,
      ),
      false,
    );
    const post = { ...read, operations: [{ effect: 'read', method: 'POST' }] };
    assert.equal(ModaApprove.autoCovers('task.api.plug', post, null), false);
    const write = {
      ...read,
      operations: [
        { effect: 'read', method: 'GET' },
        { effect: 'write', method: 'POST' },
      ],
    };
    assert.equal(ModaApprove.autoCovers('task.api.plug', write, null), false);
    assert.equal(ModaApprove.autoCovers('task.api.plug', { ...read, operations: [] }, null), false);
  });

  test('다른 승인은 자동 모드로 정하지 않는다', () => {
    assert.equal(ModaApprove.autoCovers('code.pr.merge', null, null), false);
    assert.equal(ModaApprove.autoCovers('browser.site.login', null, null), false);
  });
});

describe('ApprovalForbidden', () => {
  test('끝 마디가 지우기 · 보내기 · 결제면 막는다', () => {
    for (const action of ['blog.post.delete', 'mail.list.send', 'shop.order.pay', 'x.y.remove'])
      assert.throws(() => ApprovalForbidden.assert(action), RuleViolation);
    for (const action of ['browser.site.publish', 'code.pr.merge', 'task.api.plug'])
      assert.doesNotThrow(() => ApprovalForbidden.assert(action));
  });
});
