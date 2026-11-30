import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JobView } from './click-views';

// browser_job의 답에 사이트 일을 움직이는 방법을 싣는다 (설정 browserMode, 2026-11-30): 기본 code, mcp면 Playwright MCP만
test('browser_job의 답: browser_mode는 설정을 따르고 기본은 code', () => {
  assert.equal(new JobView(null, null).toJSON().browser_mode, 'code');
  assert.equal(new JobView(null, null, null, null, 'mcp').toJSON().browser_mode, 'mcp');
});
