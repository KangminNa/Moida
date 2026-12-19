import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { ChatTurn } from './chat-turn';
import { Json } from './json';
import { PromptPack } from './prompt-pack';

// 대화의 대상 컴퓨터 (T3 2026-12-18): 관리자가 고른 컴퓨터가 있으면 지시문에 "일할 컴퓨터" 단락이 붙는다

const pack = PromptPack.read(resolve(__dirname, '../../../skills'));
const HUB = 'aaaaaaaa-0000-4000-8000-000000000001';

test('고른 컴퓨터가 있으면 일할 컴퓨터 단락', () => {
  const turn = ChatTurn.from(Json.of({ chat: { chatId: 'c1', turn: 1, targetHubId: HUB } }));
  assert.equal(turn?.targetHubId, HUB);
  const text = turn?.part(pack) ?? '';
  assert.match(text, /# 일할 컴퓨터/);
  assert.ok(text.includes(HUB));
});

test('이 서버 대화에는 단락이 없다', () => {
  const turn = ChatTurn.from(Json.of({ chat: { chatId: 'c1', turn: 1 } }));
  assert.equal(turn?.targetHubId, null);
  assert.doesNotMatch(turn?.part(pack) ?? '', /일할 컴퓨터/);
});

// 지시 바꾸기 (H4h 2026-12-19): 바꾼 회차는 앞 지시를 알고 "앞에서 한 일은 두고 잇기" 단락이 붙는다
test('지시를 바꾼 회차에는 바뀐 지시 단락', () => {
  const chat = { chatId: 'c1', turn: 3, redirect: { turn: 2, before: '엑셀 정리' } };
  const text = ChatTurn.from(Json.of({ chat }))?.part(pack) ?? '';
  assert.match(text, /# 관리자가 지시를 바꿨어요/);
  assert.match(text, /2회차\(지시: 엑셀 정리\)/);
  assert.doesNotMatch(
    ChatTurn.from(Json.of({ chat: { chatId: 'c1', turn: 1 } }))?.part(pack) ?? '',
    /지시를 바꿨어요/,
  );
});
