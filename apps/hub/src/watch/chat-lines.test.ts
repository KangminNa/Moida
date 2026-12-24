import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type ChatLine, freshLines, readChat, samePerson } from './chat-lines';
import { ChatReader } from './chat-reader';

const them = (text: string): ChatLine => ({ who: 'them', text });
const me = (text: string): ChatLine => ({ who: 'me', text });

test('모델의 답을 읽는다. 모르는 모양은 통째로 버린다', () => {
  const page = readChat(
    '답: {"with":"김민준","lines":[["them"," 안녕 "],["me",""],["me","네"]],"typing":true}',
  );
  assert.deepEqual(page, {
    with: '김민준',
    lines: [them('안녕'), me('네')],
    typing: true,
    group: false,
  });
  assert.equal(readChat('화면을 볼 수 없어요'), null);
  assert.equal(readChat('{"with":"","lines":[]}'), null);
  assert.equal(readChat('{"with":"김민준","lines":[["누구","?"]]}'), null);
});

test('새 말만 고른다: 밀려 올라가도, 끝 줄을 다르게 읽어도 맞고, 이어지지 않으면 null', () => {
  const before = [them('회의 언제예요?'), me('3시요'), them('네 알겠습니다')];
  assert.deepEqual(freshLines(before, before), []);
  assert.deepEqual(freshLines(before, [...before.slice(1), them('자료도 주세요')]), [
    them('자료도 주세요'),
  ]);
  // 앞에 잘못 읽은 끝 줄은 새 말이 아니다
  const misread = [...before.slice(0, 2), them('전혀 다르게 읽은 줄')];
  assert.deepEqual(freshLines(misread, [...before, them('자료도 주세요')]), [
    them('자료도 주세요'),
  ]);
  assert.equal(freshLines(before, [them('다른 방의 말'), me('다른 답')]), null);
});

test('같은 사람: 띄어쓰기와 끝의 님 · 씨만 넘어간다', () => {
  assert.equal(samePerson('김 민준', '김민준님'), true);
  assert.equal(samePerson('김민준', '김민준2'), false);
  assert.equal(samePerson('', ''), false);
});

test('작은 창은 한 장, 큰 창은 전체와 아래쪽을 나눠 찍는다', () => {
  const rect = (w: number, h: number) => ({ x: 0, y: 0, w, h });
  assert.deepEqual(ChatReader.shots(rect(900, 900)), [{}]);
  const wide = ChatReader.shots(rect(2560, 1440));
  assert.equal(wide.length, 4);
  const crops = wide.slice(1).map((s) => s.crop as number[]);
  assert.equal(crops[0]?.[0], 0);
  assert.equal(crops.at(-1)?.[2], 1);
  for (let i = 1; i < crops.length; i++)
    assert.ok((crops[i]?.[0] ?? 1) < (crops[i - 1]?.[2] ?? 0), '사이가 비지 않는다');
  assert.ok(
    crops.every((c) => c[3] === 1 && (c[1] ?? 0) > 0.3),
    '아래쪽만',
  );
});
