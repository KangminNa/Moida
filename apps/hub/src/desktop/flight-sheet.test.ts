import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BookFile } from '../book-file';
import { type Routine, RoutineBook } from '../routine-book';
import { FlightRoutine } from './flight-routine';
import { FlightSheet } from './flight-sheet';
import { sheetsView } from './open-sheets';
import type { PilotAct } from './pilot-answer';

// 정답지 (docs/허브.md 5m-2장): 보내는 일의 차례를 이름과 글 없이 배우고, 막힌 곳을 남긴다

const TALK = { app: 'talk', site: '' };
const GOAL = "민준이에게 '안녕'이라고 보낸다";
const click = (on: string): PilotAct => ({ kind: 'click', x: 1, y: 1, on });
const double = (on: string): PilotAct => ({ kind: 'double', x: 1, y: 1, on });
const type = (text: string): PilotAct => ({ kind: 'type', text });
const send = (to: string, text: string): PilotAct => ({
  kind: 'send',
  at: { x: 1, y: 1 },
  to,
  text,
});

interface Turn {
  readonly acts: readonly PilotAct[];
  /** 화면이 그대로다 */
  readonly still?: true;
  readonly failed?: { readonly act: PilotAct; readonly code: string };
}

const OK: readonly Turn[] = [
  { acts: [click('검색')] },
  { acts: [click('검색 칸'), type('민준')] },
  { acts: [double('김민준')] },
  { acts: [click('입력 칸'), type('안녕'), send('김민준', '안녕')] },
];

function setup() {
  let list: readonly Routine[] = [];
  const file = {
    get list() {
      return list;
    },
    put: (_v: string, next: readonly Routine[]) => {
      list = JSON.parse(JSON.stringify(next));
    },
  } as unknown as BookFile<Routine>;
  const book = new RoutineBook(file);
  /** 일 하나. 돌려주는 것은 모델에게 알린 글 */
  const fly = (
    turns: readonly Turn[],
    end: { done?: boolean; seen?: boolean; to?: string; text?: string; sent?: false } = {},
    goal = GOAL,
    feature: string | null = null,
  ) => {
    const r = new FlightRoutine(book, feature, goal);
    const told = r.begin(TALK, false);
    for (const t of turns) {
      for (const a of t.acts) r.did(a, '', TALK);
      if (t.failed) r.missedAct(t.failed.act, TALK);
      r.turned(!t.still, t.failed?.code ?? null);
    }
    const { done = true, seen = true, to = '김민준', text = '안녕' } = end;
    r.end(done, end.sent === false ? null : { to, text, seen });
    return told;
  };
  const words = () => (list[0] ? FlightSheet.words(list[0].steps) : '');
  return { fly, words, book, list: () => list };
}

test('보낸 차례를 빈칸으로 배우고, 다음에 다른 사람에게도 그대로 알린다', () => {
  const { fly, words, list } = setup();
  assert.equal(fly(OK), '');
  assert.equal(
    words(),
    '1. "검색" 누르기 / 2. "검색 칸" 누르기 / 3. [받는 사람] 쓰기 / 4. [받는 사람] 두 번 눌러 열기 / 5. "입력 칸" 누르기 / 6. [글] 쓰기 / 7. 보내기 (보내기 단추)',
  );
  assert.doesNotMatch(JSON.stringify(list()), /민준|안녕/);
  const told = fly([], { done: false, sent: false }, "서연이에게 '회의'라고 보내줘");
  assert.match(told, /^정답지 \(메시지 보내기, 전에 해낸 차례\): 1\. "검색" 누르기/);
});

test('보낸 글이 대화창에 뜬 것을 보지 못했으면 배우지 않는다', () => {
  const { fly, list } = setup();
  fly(OK, { seen: false });
  assert.deepEqual(
    list().flatMap((r) => r.steps),
    [],
  );
});

test('잘못 누른 다른 사람의 이름도 남기지 않는다', () => {
  const { fly, list } = setup();
  const [first, ...rest] = OK;
  fly([
    first as Turn,
    { acts: [click('박지훈')] },
    { acts: [click('박지훈 대화')], still: true },
    { acts: [], failed: { act: click('최유진 채팅방'), code: 'not_found' } },
    ...rest,
  ]);
  assert.doesNotMatch(JSON.stringify(list()), /지훈|유진/);
  assert.deepEqual(list()[0]?.stuck, [{ at: '이름 모르는 곳 누르기', why: 'no_change' }]);
});

test('막힌 곳은 해내지 못해도 남고, 다음에 알리고, 지나가면 지운다', () => {
  const { fly, list } = setup();
  const stuck: Turn[] = [OK[0] as Turn, OK[1] as Turn, { acts: [double('김민준')], still: true }];
  fly(stuck, { done: false, sent: false });
  assert.deepEqual(list()[0]?.steps, []);
  assert.deepEqual(list()[0]?.stuck, [{ at: '[받는 사람] 두 번 눌러 열기', why: 'no_change' }]);
  const told = fly(OK);
  assert.match(told, /^전에 막힌 곳: \[받는 사람\] 두 번 눌러 열기에서 화면이 그대로\./);
  assert.deepEqual(list()[0]?.stuck ?? [], []);
  assert.equal(list()[0]?.steps.length, 7);
});

test('더 짧게 해내면 바꾸고, 막혀서 두 번 못 하면 버린다', () => {
  const { fly, words, list } = setup();
  fly(OK);
  fly(OK);
  assert.equal(list()[0]?.ok, 1);
  const enter: PilotAct = { kind: 'send', at: null, to: '김민준', text: '안녕' };
  fly([
    { acts: [{ kind: 'key', key: 'ctrl+f', why: '' }, type('민준')] },
    { acts: [double('김민준')] },
    { acts: [type('안녕'), enter] },
  ]);
  assert.equal(
    words(),
    '1. ctrl+f 키 / 2. [받는 사람] 쓰기 / 3. [받는 사람] 두 번 눌러 열기 / 4. [글] 쓰기 / 5. 보내기 (Enter)',
  );
  assert.equal(list()[0]?.ok, 2);
  // 막힌 곳 없이 사람에게 물으려고 멈춘 것은 정답지의 탓이 아니다
  for (let i = 0; i < 3; i++) fly([OK[0] as Turn], { done: false, sent: false });
  assert.equal(list()[0]?.steps.length, 5);
  for (let i = 0; i < 2; i++)
    fly([{ acts: [click('검색')], still: true }], { done: false, sent: false });
  assert.deepEqual(list()[0]?.steps, []);
});

test('보낸 메시지를 읽는 일에는 정답지를 주지 않는다', () => {
  const { fly } = setup();
  fly(OK);
  assert.equal(fly([], { sent: false }, '민준이가 보낸 메시지를 읽는다'), '');
  assert.equal(fly([], { sent: false }, '김민준과의 대화를 읽는다'), '');
});

test('기능을 고른 일의 두 번 누르기도 배운다. 보내는 일이 아니면 이름을 둔다', () => {
  const { fly, words } = setup();
  fly([{ acts: [double('보고서.xlsx')] }], { sent: false }, '보고서를 연다', '파일 열기');
  assert.equal(words(), '1. "보고서.xlsx" 두 번 눌러 열기');
});

test('앱 화면에 보이고, 하나를 지운다', () => {
  const { fly, book, list } = setup();
  let told = 0;
  book.changed = () => {
    told += 1;
  };
  fly(OK);
  const [item] = sheetsView(book).items;
  assert.deepEqual([item?.where, item?.feature, item?.steps.length], ['talk', '메시지 보내기', 7]);
  book.forget('없는 것');
  assert.equal(list().length, 1);
  book.forget(item?.id ?? '');
  assert.deepEqual(list(), []);
  assert.ok(told >= 2);
});
