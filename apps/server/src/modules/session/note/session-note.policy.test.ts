import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { type NoteFound, type NoteTurn, SessionNotePolicy } from './session-note.policy';
import type { NoteItem } from './session-note.query';
import { SessionNoteAnswerInput } from './session-note-answer.input';
import { SessionNoteAskPolicy } from './session-note-ask.policy';

const turn = (n: number, say: string, answer: string): NoteTurn => ({
  n,
  day: '12-10',
  say,
  answer,
});
const found = (turn: number, text: string, more: Partial<NoteFound> = {}): NoteFound => ({
  kind: 'made',
  text,
  gone: '',
  turn,
  ...more,
});
const turns = [
  turn(1, '검색창을 만들자', '첫 화면에 둥근 검색창을 두는 안이에요. 진행할까요?'),
  turn(2, '진행', '검색창을 만들었어요 (커밋 a1b2c3d). 테스트 1,240개가 통과했어요.'),
  turn(3, '목록으로 바꿔줘', '왼쪽 목록으로 바꾸면 검색창이 없어져요. 그렇게 할까요?'),
  turn(4, '응', '바꿨어요.'),
];
const settle = (f: NoteFound, after = 0) => SessionNotePolicy.settle(f, turns, after);

describe('결론의 근거', () => {
  test('짧게 승인한 말은 앞의 제안까지 근거다', () => {
    assert.deepEqual(
      SessionNotePolicy.evidence(turns, 4).map((t) => t.n),
      [3, 4],
    );
    assert.deepEqual(
      settle(found(4, '첫 화면을 왼쪽 목록으로 바꿨다', { kind: 'removed', gone: '검색창' })),
      {
        kind: 'removed',
        text: '첫 화면을 왼쪽 목록으로 바꿨다 (없어진 것: 검색창)',
        fromN: 3,
        n: 4,
      },
    );
    const chain = [1, 2, 3, 4, 5].map((n) => turn(n, '진행', `안 ${n}`));
    assert.deepEqual(
      SessionNotePolicy.evidence(chain, 5).map((t) => t.n),
      [3, 4, 5],
      '앞으로 둘까지',
    );
  });

  test('이름이 글에 이미 있으면 덧붙이지 않는다', () => {
    assert.equal(settle(found(4, '검색창을 없앴다', { gone: '검색창' }))?.text, '검색창을 없앴다');
  });

  test('없는 회차 · 앞에서 읽은 회차 · 근거에 없는 숫자나 커밋 번호 · 근거에 없는 이름은 버린다', () => {
    assert.ok(settle(found(2, '검색창을 만들었다 (a1b2c3d)')));
    assert.ok(settle(found(2, '테스트 1240개 통과')), '천 단위 쉼표는 같은 수');
    assert.equal(settle(found(9, '검색창을 만들었다')), null);
    assert.equal(settle(found(2, '검색창을 만들었다'), 2), null);
    assert.equal(settle(found(2, '검색창을 만들었다 (deadbe1)')), null);
    assert.equal(settle(found(2, '15분마다 다시 읽는다')), null);
    assert.equal(settle(found(4, '첫 화면을 바꿨다', { gone: '캘린더' })), null);
    assert.equal(settle(found(2, '')), null);
    assert.equal(settle(found(2, '가'.repeat(161))), null);
  });
});

describe('모델에게 줄 글과 답', () => {
  test('새 회차만 싣고, 앞의 두 회차는 앞에서 읽음으로 붙인다', () => {
    const known: NoteItem[] = [{ id: 'x', kind: 'made', text: '검색창을 만들었다', n: 2 }];
    const got = SessionNoteAskPolicy.of(turns, 3, known);
    assert.equal(got?.toN, 4);
    assert.match(
      got?.text ?? '',
      /^있던 결론:\nc1 \| 만듦 \| 2 \| 검색창을 만들었다\n\n세션:\n\[2\] \(앞에서 읽음\) 12-10 사람: 진행/,
    );
    assert.match(got?.text ?? '', /\n\[4\] 12-10 사람: 응\n답: 바꿨어요\.$/);
    assert.equal(SessionNoteAskPolicy.of(turns, 4, known), null, '새 회차가 없다');
  });

  test('길면 들어간 회차까지만 읽고 나머지는 다음에', () => {
    const long = Array.from({ length: 40 }, (_, i) => turn(i + 1, `일 ${i}`, '가'.repeat(1280)));
    const one = SessionNoteAskPolicy.of(long, 0, []);
    assert.ok(one && one.toN < 40 && one.text.length < 25_000);
    assert.match(
      SessionNoteAskPolicy.of(long, one.toN, [])?.text ?? '',
      new RegExp(`\\[${one.toN + 1}\\] 12`),
    );
  });

  const answer = (text: string) =>
    SessionNoteAnswerInput.fromTool({ id: '01890000-0000-7000-8000-000000000000', text }).answer;

  test('모양이 틀린 줄은 버리고 여덟 줄까지', () => {
    const line = (i: number) => ({ kind: '지움', text: `줄 ${i}`, gone: '검색창', turn: i });
    const got = answer(
      `답: ${JSON.stringify({ lines: [{ kind: '모름', text: 'x', turn: 1 }, { kind: '만듦', text: 'x', turn: '1' }, ...Array.from({ length: 12 }, (_, i) => line(i))], ends: ['c2', 'x', 3] })}`,
    );
    assert.equal(got.lines.length, 8);
    assert.deepEqual(got.lines[0], { kind: 'removed', text: '줄 0', gone: '검색창', turn: 0 });
    assert.deepEqual(got.ends, [1]);
    assert.throws(() => answer('없어요'));
  });
});
