import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AppWordsPolicy } from './app-words.policy';

const clean = (goal: string, text: string, labels: string[] = []) => {
  try {
    AppWordsPolicy.assertClean(goal, labels, [text]);
    return true;
  } catch {
    return false;
  }
};

test('받는 사람 · 보낸 글 · 연락처가 섞인 글은 막는다', () => {
  const goal = '최유나와 김도윤에게 "회의를 3시로 옮겨요"라고 쪽지를 보내줘';
  assert.equal(clean(goal, '받는 사람 칸에 최유나를 적는다'), false);
  assert.equal(clean(goal, '김도윤을 고른다'), false);
  assert.equal(clean(goal, '회의를 3시로 옮겨요를 적는다'), false);
  assert.equal(clean('', 'me@example.com으로 보낸다'), false);
  assert.equal(clean('', '010-1234-5678로 찾는다'), false);
  assert.equal(clean('한지민, 오세훈한테 알려줘', '한지민을 누른다'), false);
});

test('기능의 말은 그대로 둔다', () => {
  const goal = '김도윤에게 "보내기"를 눌러 쪽지를 보내줘';
  assert.equal(clean(goal, '위쪽 봉투 아이콘을 누르고 받는 사람을 고른다', []), true);
  assert.equal(clean(goal, '아래 보내기를 누른다', ['보내기']), true, '따옴표 안이 단추 이름');
  assert.equal(clean('새 쪽지를 김도윤에게 보내줘', '새 쪽지를 누른다'), true);
  assert.equal(clean('친구에게 쪽지 보내기', '친구 탭을 연다'), true);
  assert.equal(clean('쪽지함께 보기', '쪽지함을 연다'), true);
  assert.equal(clean('팀 채팅방의 모두에게 알려줘', '모두 고르기를 누른다'), true);
});
