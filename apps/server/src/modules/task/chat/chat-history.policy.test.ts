import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ChatHistory, type ChatTurnRow } from './chat-history.policy';

// 이전 대화 줄이기 (S1c): 마지막 4회차는 다 싣고, 그 앞 40회차는 제목 줄, 더 앞은 당겨 읽으라는 한 줄

const turn = (n: number): ChatTurnRow =>
  ({
    id: `t${n}`,
    instruction: `${n}번째 말\n둘째 줄`,
    result: { text: `${n}번째 답` },
    status: 'done',
    wait_reason: null,
    payload: { chat: { turn: n } },
  }) as ChatTurnRow;

const turns = (count: number) => Array.from({ length: count }, (_, i) => turn(i + 1));

describe('ChatHistory.of', () => {
  test('4회차 이하는 다 싣는다', () => {
    const lines = ChatHistory.of(turns(2));
    assert.deepEqual(
      lines.map((l) => l.from),
      ['owner', 'agent', 'owner', 'agent'],
    );
    assert.equal(lines[0]?.text, '1번째 말\n둘째 줄');
  });

  test('앞 회차는 제목 줄', () => {
    const lines = ChatHistory.of(turns(6));
    assert.deepEqual(lines.slice(0, 2), [
      { from: 'title', text: '1회차 · 1번째 말 · done' },
      { from: 'title', text: '2회차 · 2번째 말 · done' },
    ]);
    assert.equal(lines.length, 2 + 8);
  });

  test('44회차보다 앞은 more 한 줄', () => {
    const lines = ChatHistory.of(turns(50).slice(-ChatHistory.TURNS));
    assert.deepEqual(lines[0], { from: 'more', text: '1~6회차' });
    assert.equal(lines.filter((l) => l.from === 'title').length, ChatHistory.TITLES);
    assert.equal(lines.at(-1)?.text, '50번째 답');
  });

  test('긴 말은 줄인다', () => {
    const long = { ...turn(1), instruction: 'ㄱ'.repeat(5000) };
    const text = ChatHistory.of([long])[0]?.text ?? '';
    assert.ok(text.endsWith('…(줄임)'));
    assert.equal(text.length, ChatHistory.TEXT_MAX + ' …(줄임)'.length);
  });
});
