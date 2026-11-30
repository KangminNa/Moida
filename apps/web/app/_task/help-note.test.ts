import assert from 'node:assert/strict';
import { test } from 'node:test';
import { continueNote, helpOf } from './help-note.ts';
import { HELP_CONTINUE_NOTE } from './labels.ts';

// 같이 하기 카드 (2026-11-30): 러너의 요청 메모에서 까닭 · 물음을 읽고, "이어서 하기"의 말을 정한다
test('요청 메모에서 까닭과 물음을 읽는다 (물음은 없을 수 있다)', () => {
  assert.deepEqual(helpOf('같이 하기: 발행 버튼이 안 보여요 · 물음: 분류를 골라 주세요'), {
    reason: '발행 버튼이 안 보여요',
    ask: '분류를 골라 주세요',
  });
  assert.deepEqual(helpOf('같이 하기: 저장이 안 돼요'), { reason: '저장이 안 돼요', ask: null });
  assert.equal(helpOf('분류는 일상으로 골랐어요'), null, '정한 뒤의 말은 요청 메모가 아니다');
  assert.equal(helpOf(null), null);
});

test('이어서 하기: 적은 말, 비었으면 기본 말', () => {
  assert.equal(continueNote('  일상으로 골랐어요 ', HELP_CONTINUE_NOTE), '일상으로 골랐어요');
  assert.equal(continueNote('   ', HELP_CONTINUE_NOTE), HELP_CONTINUE_NOTE);
});
