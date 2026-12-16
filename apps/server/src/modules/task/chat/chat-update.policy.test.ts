import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { type ChatPlaceRow, ChatUpdates } from './chat-update.policy';
import { TurnDeliver } from './turn-deliver.policy';

// 끝난 작업이 남기는 소식 중 관리자에게 돌아가는 말(said)

const place = (more: Partial<ChatPlaceRow>, chat: Record<string, unknown> = {}): ChatPlaceRow => ({
  id: 't1',
  root_id: 't1',
  status: 'done',
  result: { text: '요약했어요' },
  title: '대화 · 아침 요약',
  agent_id: 'a1',
  space_id: 's1',
  chat_id: 'c1',
  payload: { chat: { chatId: 'c1', turn: 1, ...chat } },
  ...more,
});

describe('ChatUpdates.settled 관리자에게 돌아가는 말', () => {
  test('최종 답 · 실패 · 덧붙인 말의 답은 said, 팀원의 일은 없음', () => {
    assert.equal(ChatUpdates.settled(place({}))?.said?.text, '요약했어요');
    const failed = ChatUpdates.settled(place({ status: 'failed', result: { error: '시간 초과' } }));
    assert.deepEqual([failed?.kind, failed?.said?.text], ['failed', '시간 초과']);
    assert.equal(ChatUpdates.settled(place({}, { reply: true }))?.said?.text, '요약했어요');
    const member = ChatUpdates.settled(place({ id: 't2' }));
    assert.deepEqual([member?.kind, member?.said], ['member_done', undefined]);
  });

  test('TurnDeliver.carry: 서버가 다시 맡긴 회차가 앞 회차에서 물려받는 받을 것', () => {
    assert.deepEqual(TurnDeliver.carry({ chat: { deliver: 'html' } }), { deliver: 'html' });
    assert.deepEqual(TurnDeliver.carry(null), { deliver: null });
  });
});
