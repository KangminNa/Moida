import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ShipWords } from './ship-words';

// 사람의 말에서 커밋 · 올리기 · PR을 읽는다 (docs/허브.md 5d-4장)

const act = (text: string) => ShipWords.read(text).act;

test('시킨 말에서 어디까지인지 읽는다', () => {
  for (const [text, want] of [
    ['PR 열어줘', 'pr'],
    ['이거 고치고 PR까지 해줘', 'pr'],
    ['버그 고친 다음 풀리퀘스트 만들어 주세요', 'pr'],
    ['테스트 돌려보고 통과하면 PR 올려줘', 'pr'],
    ['커밋하고 PR 열어', 'pr'],
    ['PR 하나 만들어줘', 'pr'],
    ['fix the bug and open a PR', 'pr'],
    ['PR ㄱㄱ', 'pr'],
    ['0원이면 API를 부르지 않게 고치고 PR 열어줘', 'pr'],
    ['테스트는 지우지 말고 PR 열어줘', 'pr'],
    ['PR 열어줘. main은 건드리지 마', 'pr'],
    ['다 되면 푸시해줘', 'push'],
    ['커밋하고 푸시까지 부탁해', 'push'],
    ['커밋 올려줘', 'push'],
    ['테스트 파일은 빼고 커밋만 해줘', 'commit'],
    ['PR 말고 커밋만 해줘', 'commit'],
    ['PR은 내가 열게, 커밋만 해줘', 'commit'],
    ['PR은 열지 않고 커밋까지만 해줘', 'commit'],
    ['commit the changes', 'commit'],
  ] as const)
    assert.equal(act(text), want, text);
});

test('시키지 않은 말은 시킨 것으로 보지 않는다', () => {
  for (const text of [
    '이거 고쳐줘',
    'PR 여는 방법 알려줘',
    'PR 열었어?',
    'PR 열지 마',
    '커밋은 하지 말고 고치기만 해줘',
    '커밋하지 말아줘',
    'PR은 아직 안 열어도 돼, 고쳐줘',
    '마지막 커밋 확인해줘',
    '커밋한 내용 보여줘',
    'PR 목록 보여줘',
    'PR 만들어진 거 보여줘',
    'PR 열어줘야 하나?',
    '커밋하고 나서 생긴 버그 고쳐줘',
    "don't commit yet",
    '커밋이나 PR은 하지 말고 설명해줘',
    'PR은 아직 필요 없어, 고쳐줘',
    'APR 계산 고쳐줘',
  ])
    assert.equal(act(text), null, text);
});

test('붙여 넣은 코드 · 인용 · 긴 글 가운데는 읽지 않는다', () => {
  assert.equal(act('이 파일 정리해줘\n```\nPR 열어줘\n```'), null);
  assert.equal(act('이 말이 무슨 뜻이야\n> PR 열어줘'), null);
  assert.equal(act('`PR 열어줘`라고 적힌 글자를 지워줘'), null);
  const page = Array.from({ length: 80 }, (_, i) => `설명 ${i}번째 줄이고 길게 이어지는 문서예요`);
  const mixed = [...page.slice(0, 40), 'PR 열어줘', ...page.slice(40)].join('\n');
  assert.equal(act(`이 문서대로 고쳐줘\n${mixed}`), null);
  assert.equal(act(`이 문서대로 고치고 PR 열어줘\n${mixed}`), 'pr');
  assert.equal(act(`${mixed}\n\n다 하면 PR 열어줘`), 'pr');
});

test('하지 말라는 말과 CI를 이어 고치라는 말', () => {
  assert.equal(ShipWords.read('아니 PR은 열지 마').stop, true);
  assert.equal(ShipWords.read('PR 열어줘').stop, false);
  assert.equal(ShipWords.read('제목은 짧게, CI 실패하면 알아서 고쳐줘').follow, true);
  assert.equal(ShipWords.read('PR 열고 테스트 깨지면 이어서 고쳐줘').follow, true);
  assert.equal(ShipWords.read('CI 실패해도 고치지 마').follow, false);
  assert.equal(ShipWords.read('CI 실패하면 멈추지 않고 고쳐줘').follow, true);
  assert.equal(ShipWords.read('CI가 왜 실패했는지 알려줘').follow, false);
});

test('시킨 데보다 멀리 가지 않는다', () => {
  assert.equal(ShipWords.covers('commit', 'pr'), false);
  assert.equal(ShipWords.covers('pr', 'push'), true);
  assert.equal(ShipWords.covers(null, 'commit'), false);
});
