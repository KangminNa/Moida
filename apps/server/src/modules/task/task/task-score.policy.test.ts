import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { TaskScore } from './task-score.policy';

// 재기 하나 (Moida 2 S4a): 한 번에 통과의 몫은 끝난 일(끝냄 + 실패)이 MIN_FINISHED개 넘어야 낸다
describe('TaskScore', () => {
  test('끝난 일이 적으면 판단 보류(null), 넘으면 한 번에 통과 ÷ 끝난 일', () => {
    assert.equal(TaskScore.rate({ done: 3, failed: 1, first_pass: 3 }), null);
    assert.equal(TaskScore.rate({ done: 4, failed: 1, first_pass: 3 }), 60);
    assert.equal(TaskScore.settled(TaskScore.MIN_FINISHED), true);
  });

  test('기간의 시작은 DAYS일 전, 다른 기간도 같은 계산', () => {
    const now = new Date('2026-12-02T00:00:00Z');
    assert.equal(TaskScore.since(now).toISOString(), '2026-11-02T00:00:00.000Z');
    assert.equal(TaskScore.since(now, 7).toISOString(), '2026-11-25T00:00:00.000Z');
  });

  test('돌려보냄에서 품질이 아닌 결재(결과 카드 · 로그인했어요)는 뺀다', () => {
    assert.ok(TaskScore.SKIP.includes('task.chat.result'));
    assert.ok(TaskScore.SKIP.includes('browser.site.login'));
  });
});
