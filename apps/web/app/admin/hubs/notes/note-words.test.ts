import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AppFeature, AppNote, AppOutcome } from '../../../_hub/types';
import {
  noteEffect,
  noteLines,
  noteMarks,
  notePlaces,
  outcomeRoutine,
  outcomeText,
  outcomeWhy,
} from './note-words.ts';

const note = (over: object) =>
  ({
    disabled: false,
    shaky: false,
    live: true,
    pinned: false,
    newer: 0,
    revision: 2,
    ...over,
  }) as AppNote;
const texts = (over: object) => noteMarks(note(over)).map((m) => m.text);

test('표시: 끔이 먼저, 고정한 것은 실패해도 쉬지 않는다', () => {
  assert.deepEqual(texts({}), []);
  assert.deepEqual(texts({ disabled: true, shaky: true, live: false }), ['끔']);
  assert.deepEqual(texts({ shaky: true, live: false }), ['실패가 쌓여 쉬는 중']);
  assert.deepEqual(texts({ shaky: true, pinned: true, newer: 1 }), [
    '자꾸 실패',
    'v2 고정',
    '새 버전 1',
  ]);
});

test('효과 · 줄', () => {
  assert.equal(noteEffect(null), '아직 없음');
  assert.equal(noteEffect({ runs: 3, turns: 4.24, ms: 38_400 }), '화면 4.2번 · 38초 (3건 평균)');
  assert.deepEqual(noteLines(' 하나 \n\n둘'), ['하나', '둘']);
});

test('앱 · 사이트마다 묶고, 앱 전체의 글이 없어도 기능이 있으면 보인다', () => {
  const at = (id: string, os: string | null, app: string | null, site: string | null) => ({
    id,
    os,
    app,
    site,
  });
  const notes = [at('n1', 'macos', 'kakaotalk', null)] as AppNote[];
  const features = [
    at('f1', null, null, 'mail.example.com'),
    at('f2', 'macos', 'kakaotalk', null),
    at('f3', 'windows', 'kakaotalk', null),
  ] as AppFeature[];
  assert.deepEqual(
    notePlaces(notes, features).map((p) => [
      p.name,
      p.where,
      p.note?.id,
      p.features.map((f) => f.id),
    ]),
    [
      ['kakaotalk', 'macOS', 'n1', ['f2']],
      ['kakaotalk', 'Windows', undefined, ['f3']],
      ['mail.example.com', '사이트', undefined, ['f1']],
    ],
  );
});

test('해낸 횟수와 못 끝낸 까닭 (D1c-1). 사용법이 없는 앱도 해 본 일이 있으면 보인다', () => {
  const one = {
    os: 'macos',
    app: 'slack',
    site: null,
    runs: 12,
    done: 9,
    turns: 6.2,
    ms: 31_400,
    why: [
      { code: 'no_change', count: 2 },
      { code: 'timeout', count: 1 },
    ],
    fails: [],
    named: 0.8,
    routine: { runs: 5, ms: 12_300, plainMs: 41_000 },
  } as AppOutcome;
  assert.equal(outcomeRoutine(one), '배운 순서로 5번 · 평균 12초 (순서 없이 41초)');
  assert.equal(
    outcomeRoutine({ ...one, routine: { runs: 1, ms: 9_000, plainMs: null } }),
    '배운 순서로 1번 · 평균 9초',
  );
  assert.equal(outcomeRoutine({ ...one, routine: null }), '');
  assert.match(outcomeRoutine({ ...one, routine: null, named: 0.1 }), /배우기 어려워요/);
  assert.equal(outcomeText(one), '12번 중 9번 성공 · 평균 6차례 · 31초');
  assert.equal(outcomeWhy(one), '눌러도 화면이 그대로 2 · 시간이 다 됨 1');
  assert.equal(outcomeText({ ...one, done: 0, turns: null, ms: null }), '12번 중 0번 성공');
  assert.deepEqual(
    notePlaces([], [], [one]).map((p) => [p.name, p.outcome?.runs]),
    [['slack', 12]],
  );
});
