import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ToolErrorText } from './tool-error-text';

// 도구 오류의 화면 한 줄 (2026-12-07): 원문 태그 · 영어 CLI 오류가 진행 줄에 보이지 않게

describe('ToolErrorText', () => {
  test('없는 도구 · 입력 오류는 짧은 한국어로, 태그는 벗기고, 서버 문구는 그대로', () => {
    assert.equal(
      ToolErrorText.readable(
        '<tool_use_error>Error: No such tool available: mcp__moida__set_deliver</tool_use_error>',
      ),
      '쓸 수 없는 도구를 불렀어요: set_deliver',
    );
    assert.equal(
      ToolErrorText.readable(
        '<tool_use_error>InputValidationError: mcp__moida__room_open failed due to the following issue: ...</tool_use_error>',
      ),
      '도구 입력이 맞지 않아요: room_open',
    );
    assert.equal(
      ToolErrorText.readable('하루 10개까지 작업을 열어요'),
      '하루 10개까지 작업을 열어요',
    );
    assert.equal(ToolErrorText.readable('<tool_use_error></tool_use_error>'), '도구가 실패했어요');
    assert.equal(ToolErrorText.readable('가'.repeat(400)).length, 301);
  });
});
