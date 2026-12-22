import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AppNote } from '../../../_hub/types';
import { noteEffect, noteLines, noteMarks } from './note-words.ts';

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
