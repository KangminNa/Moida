import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ToolHook } from './tool-hook';
import { toolUsed } from './tool-used';

test('우리가 훅만 넣은 Codex는 쓴 것이 아니다. 로그인하거나 대화를 열면 쓴 것이다', () => {
  const home = mkdtempSync(join(tmpdir(), 'used-'));
  assert.equal(toolUsed('codex', {}, home), false);
  new ToolHook('codex', '/x/moida-context', 'darwin', {}, home).install();
  assert.equal(toolUsed('codex', {}, home), false);
  writeFileSync(join(home, '.codex', 'auth.json'), '{}');
  assert.equal(toolUsed('codex', {}, home), true);
  assert.equal(toolUsed('claude_code', {}, home), false);
  mkdirSync(join(home, '.claude', 'projects'), { recursive: true });
  assert.equal(toolUsed('claude_code', {}, home), true);
  // 폴더를 따로 적어 두었으면 거기를 본다
  assert.equal(toolUsed('codex', { CODEX_HOME: join(home, 'other') }, home), false);
});
