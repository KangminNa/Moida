import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ToolLabel } from './tool-label';

test('서버 머리를 떼고, 바깥 커넥터는 서버 이름을 남긴다', () => {
  assert.equal(ToolLabel.short('mcp__x-pc__pc_status'), 'pc_status');
  assert.equal(ToolLabel.short('mcp__moida__drive_put a.md'), 'drive_put a.md');
  assert.equal(ToolLabel.short('mcp__x-my_tool__search'), 'my_tool search');
  assert.equal(ToolLabel.short('Read'), 'Read');
});

test('아는 도구는 하는 일로, 모르는 도구는 null', () => {
  assert.equal(ToolLabel.doing('mcp__x-pc__pc_status'), '컴퓨터 작업 기다리는 중');
  assert.equal(ToolLabel.doing('hub_do'), '화면 보며 일하는 중');
  assert.equal(ToolLabel.doing('Read src/a.ts'), '파일 읽는 중 · src/a.ts');
  assert.equal(ToolLabel.doing('drive_put'), null);
  assert.equal(ToolLabel.doing('constructor'), null);
});
