import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  afterSave,
  EMPTY_DESK,
  placeOf,
  plainBreaks,
  putDraft,
  putNote,
  quoteOf,
} from './code-notes.ts';

const note = (id: string, path: string, line: number, body = '고쳐 줘') => ({
  id,
  path,
  line,
  to: null,
  quote: '',
  body,
});

test('메모: 파일 · 줄 차례로 두고, 같은 id는 바꾸고, 비우면 지운다', () => {
  let desk = putNote(EMPTY_DESK, note('1', 'b.ts', 1));
  desk = putNote(desk, note('2', 'a.ts', 9));
  desk = putNote(desk, note('3', 'a.ts', 2));
  assert.deepEqual(
    desk.notes.map((n) => n.id),
    ['3', '2', '1'],
  );
  desk = putNote(desk, note('2', 'a.ts', 9, '다르게'));
  assert.equal(desk.notes.find((n) => n.id === '2')?.body, '다르게');
  assert.equal(putNote(desk, note('2', 'a.ts', 9, ' ')).notes.length, 2);
});

test('메모의 자리: 줄이 밀리면 같은 코드를 따라가고, 사라졌으면 적은 줄', () => {
  const text = 'a\nb\nc\nd';
  assert.equal(quoteOf(text, 2, 3), 'b\nc');
  assert.equal(placeOf(`새 줄\n${text}`, { line: 2, quote: 'b\nc' }), 3);
  assert.equal(placeOf('b\nx\nb', { line: 3, quote: 'b' }), 3);
  assert.equal(placeOf('x\ny', { line: 9, quote: 'b' }), 2);
  assert.equal(placeOf(text, { line: 2, quote: '' }), 2);
});

test('저장한 뒤: 그사이 더 고친 글은 새 내용 위에서 잇는다', () => {
  const desk = putDraft(EMPTY_DESK, 'a.ts', { sha: 'old', text: '하나' });
  assert.deepEqual(afterSave(desk, 'a.ts', '하나', 'new').drafts, {});
  assert.deepEqual(afterSave(desk, 'a.ts', '하', 'new').drafts, {
    'a.ts': { sha: 'new', text: '하나' },
  });
  assert.equal(plainBreaks('a\r\nb\rc\n'), 'a\nb\nc\n');
});
