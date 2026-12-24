import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AppFeature, AppNote } from '../../../_hub/types';
import { noteEffect, noteLines, noteMarks, notePlaces } from './note-words.ts';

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
