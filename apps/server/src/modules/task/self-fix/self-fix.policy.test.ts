import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { ErrorMarkView } from '../../platform';
import { SelfFixPolicy } from './self-fix.policy';

// 맡길 오류 고르기와 모을 실패 (Moida 고치기, 2026-12-12)

function mark(id: string, round = 1): ErrorMarkView {
  return { id, round } as ErrorMarkView;
}

describe('SelfFixPolicy', () => {
  test('열린 고치기 일이 있거나 하루 한도면 맡기지 않는다', () => {
    const marks = [mark('a')];
    assert.equal(SelfFixPolicy.pick(marks, 1, 0, new Set()), null);
    assert.equal(SelfFixPolicy.pick(marks, 0, SelfFixPolicy.DAILY_MAX, new Set()), null);
    assert.equal(SelfFixPolicy.pick(marks, 0, 0, new Set())?.id, 'a');
  });

  test('이미 일이 있는 회차는 건너뛰고, 회차가 오르면 다시 맡긴다', () => {
    const asked = new Set([SelfFixPolicy.requestIdOf(mark('a'))]);
    assert.equal(SelfFixPolicy.pick([mark('a'), mark('b')], 0, 0, asked)?.id, 'b');
    assert.equal(SelfFixPolicy.pick([mark('a', 2)], 0, 0, asked)?.id, 'a');
  });

  test('확인 · 로그인 · 고치기 일 자신의 실패는 모으지 않는다', () => {
    for (const kind of ['ai_test', 'ai_signin', 'tool_check', 'self_fix', null])
      assert.equal(SelfFixPolicy.notes(kind), false);
    for (const kind of ['general', 'code', 'browse']) assert.equal(SelfFixPolicy.notes(kind), true);
  });
});
