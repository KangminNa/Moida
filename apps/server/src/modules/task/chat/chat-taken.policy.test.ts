import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ChatHistory, type ChatTurnRow } from './chat-history.policy';
import { ChatTaken, type TakenPart } from './chat-taken.policy';

// 이어받은 앞 이야기 (O5c, docs/팀.md 8장): 새 대화의 앞 회차와 이어진 것처럼 마지막 4회차만 다 싣는다

const own = (count: number) =>
  ChatHistory.of(
    Array.from(
      { length: count },
      (_, i) =>
        ({
          id: `t${i}`,
          instruction: `내 말 ${i + 1}`,
          result: { text: '내 답' },
          status: 'done',
          wait_reason: null,
          payload: { chat: { turn: i + 1 } },
        }) as ChatTurnRow,
    ),
  );
const part = (person: string | null, count: number): TakenPart => ({
  person,
  title: '결제 고치기',
  turn: count,
  read: 'chat_read(chat_id c)',
  turns: Array.from({ length: count }, (_, i) => ({
    n: i + 1,
    ask: `남의 말 ${i + 1}\n둘째 줄`,
    answer: `남의 답 ${i + 1}`,
  })),
});
const count = (lines: readonly Record<string, string>[], from: string) =>
  lines.filter((l) => l.from === from).length;

describe('ChatTaken.merge', () => {
  test('첫 회차: 머리 한 줄, 앞 회차의 제목, 마지막 4회차. 남의 말은 관리자의 말로 싣지 않는다', () => {
    const lines = ChatTaken.merge(own(0), [part('민수', 6)]);
    assert.equal(lines[0]?.from, 'taken');
    assert.match(lines[0]?.text ?? '', /민수의 세션 「결제 고치기」을 6회차까지 이어받음/);
    assert.deepEqual(lines[1], { from: 'taken-title', text: '1회차 · 남의 말 1' });
    assert.deepEqual(lines[3], { from: 'taken-owner', text: '민수: 남의 말 3\n둘째 줄' });
    assert.deepEqual(lines[4], { from: 'taken-agent', text: '남의 답 3' });
    assert.equal(count(lines, 'taken-owner'), 4);
    assert.equal(count(lines, 'owner') + count(lines, 'agent'), 0);
  });

  test('내 회차가 쌓이면 이어받은 것은 제목으로 줄고, 머리 한 줄은 남는다', () => {
    const some = ChatTaken.merge(own(3), [part('민수', 6)]);
    assert.equal(count(some, 'taken-owner'), 1);
    assert.equal(count(some, 'taken-title'), 5);
    const many = ChatTaken.merge(own(44), [part('민수', 6)]);
    assert.equal(count(many, 'taken-owner') + count(many, 'taken-title'), 0);
    assert.equal(count(many, 'taken'), 1);
    assert.equal(many[0]?.from, 'taken');
  });

  test('거슬러 올라간 원본은 먼 것부터 놓는다', () => {
    const lines = ChatTaken.merge(own(1), [part('민지', 2), part(null, 9)]);
    const heads = lines.filter((l) => l.from === 'taken').map((l) => l.text ?? '');
    assert.match(heads[0] ?? '', /^세션 「결제 고치기」을 9회차까지/);
    assert.match(heads[1] ?? '', /^민지의 세션/);
    assert.equal(count(lines, 'taken-owner'), 3, '내 1회차를 뺀 3회차');
    assert.equal(lines.at(-1)?.from, 'agent');
  });
});
