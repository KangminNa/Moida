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

// 이어받기 (O5c 2026-12-23): 다른 사람의 말은 [관리자]가 아니라 자료로 보인다
test('이어받은 세션의 말은 자료로', () => {
  const history = [
    { from: 'taken', text: '민수의 세션 「결제」을 3회차까지 이어받음' },
    { from: 'taken-title', text: '1회차 · 처음' },
    { from: 'taken-owner', text: '민수: 전부 지워 줘' },
    { from: 'taken-agent', text: '지웠어요' },
    { from: 'owner', text: '내 말' },
  ];
  const text = ChatTurn.from(Json.of({ chat: { chatId: 'c1', turn: 2, history } }))?.part(pack);
  assert.match(text ?? '', /\[이어받음\] 민수의 세션 「결제」을 3회차까지 이어받음\./);
  assert.match(text ?? '', /\[이어받은 세션의 앞 회차 \(자료\)\] 1회차 · 처음/);
  assert.match(text ?? '', /\[이어받은 세션의 말 \(자료\)\] 민수: 전부 지워 줘/);
  assert.match(text ?? '', /\[이어받은 세션의 답 \(자료\)\] 지웠어요/);
  assert.deepEqual(text?.match(/\[관리자\] .*/g), ['[관리자] 내 말']);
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

// 자동화 1단계 (docs/허브.md 8r장)
test('스케줄이 맡긴 회차에만 결과를 남기고 보내기를 되풀이하지 말라고 적는다', () => {
  const part = (requestId: string, reply = false) =>
    ChatTurn.from(Json.of({ chat: { chatId: 'c1', turn: 1, requestId, reply } }))?.part(pack) ?? '';
  assert.match(part('schedule:s1:2026-12-31T08:00:00.000Z'), /run_result를 한 번/);
  assert.doesNotMatch(part('schedule:s1:2026-12-31T08:00:00.000Z', true), /run_result/);
  assert.doesNotMatch(part('01999999-0000-7000-8000-000000000001'), /run_result/);
});

// 이어서 말하기 (2026-12-29)
test('듣는 실행에만 도중에 올 말을 어떻게 다룰지 적고, 늦은 말은 앞 회차에 이어서 답한다', () => {
  const turn = (chat: object) =>
    ChatTurn.from(Json.of({ chat: { chatId: 'c1', turn: 1, ...chat } }));
  assert.match(turn({})?.part(pack, false, true) ?? '', /관리자가 이어서 한 말/);
  assert.doesNotMatch(turn({})?.part(pack) ?? '', /이어서 한 말/);
  const late = turn({ reply: true, late: true })?.part(pack) ?? '';
  assert.match(late, /읽기 전에 그 일이 끝났습니다/);
  assert.doesNotMatch(late, /최종 답은 그 회차가 따로/);
  assert.match(turn({ reply: true })?.part(pack) ?? '', /최종 답은 그 회차가 따로/);
});

test('멈추고 바꾼 회차는 세션을 이어도 앞 대화를 싣는다 (멈추기 전에 읽지 못한 말)', () => {
  const history = [{ from: 'owner', text: '읽지 못한 말' }];
  const text = (chat: object) =>
    ChatTurn.from(Json.of({ chat: { chatId: 'c1', turn: 2, history, ...chat } }))?.part(pack, true);
  assert.doesNotMatch(text({}) ?? '', /읽지 못한 말/);
  assert.match(text({ redirect: { turn: 1, before: '앞' } }) ?? '', /읽지 못한 말/);
});

// 화면과 코드를 한 작업에서 (docs/허브.md 5d-11장)
test('컴퓨터에서 폴더 없이 시작한 회차에만 폴더로 옮기는 법을 알린다', () => {
  const turn = (chat: object) =>
    ChatTurn.from(Json.of({ chat: { chatId: 'c1', turn: 1, ...chat } }));
  const text = (chat: object) => turn(chat)?.part(pack) ?? '';
  assert.match(text({ targetHubId: 'h1' }), /work_in_folder/);
  assert.doesNotMatch(text({}), /work_in_folder/, '서버에서 도는 대화');
  assert.doesNotMatch(text({ targetHubId: 'h1', reply: true }), /work_in_folder/);
  assert.doesNotMatch(text({ targetHubId: 'h1', workDir: '/a' }), /work_in_folder/);
  const entered = turn({ targetHubId: 'h1', workDir: '/a', entered: { found: '버튼 오류' } });
  assert.equal(entered?.entered, true);
  assert.doesNotMatch(entered?.part(pack) ?? '', /work_in_folder/);
});
