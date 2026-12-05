import assert from 'node:assert/strict';
import { test } from 'node:test';
import { anchorOf, pointIn, QUOTE_MAX, quoteOf } from './comment-anchor.ts';
import { diffCount, lineDiff } from './line-diff.ts';

const show = (before: string, after: string) =>
  lineDiff(before, after)
    .map((l) => `${l.kind === 'add' ? '+' : l.kind === 'del' ? '-' : ' '}${l.text}`)
    .join('|');

test('줄 비교: 같은 글은 모두 같음, 바꾼 줄은 뺌 · 더함', () => {
  assert.equal(show('a\nb', 'a\nb'), ' a| b');
  assert.equal(show('a\nb\nc', 'a\nB\nc'), ' a|-b|+B| c');
  assert.equal(show('', 'a'), '-|+a');
  assert.equal(show('a\nc', 'a\nb\nc'), ' a|+b| c');
  assert.equal(show('a\nb\nc', 'c'), '-a|-b| c');
});

test('줄 비교: 가운데에서 옮긴 줄은 공통 줄을 가장 길게 맞춘다', () => {
  const lines = lineDiff('x\na\nb\nc\ny', 'x\nb\nc\na\ny');
  assert.deepEqual(diffCount(lines), { add: 1, del: 1 });
  assert.equal(lines.filter((l) => l.kind === 'same').length, 4);
});

test('줄 비교: 아주 긴 글도 멈추지 않는다 (앞뒤 같은 줄은 그대로)', () => {
  const many = (p: string) => Array.from({ length: 3000 }, (_, i) => `${p}${i}`).join('\n');
  const lines = lineDiff(`top\n${many('a')}\nend`, `top\n${many('b')}\nend`);
  assert.equal(lines[0]?.text, 'top');
  assert.equal(lines.at(-1)?.text, 'end');
  assert.deepEqual(diffCount(lines), { add: 3000, del: 3000 });
});

test('댓글 자리: 점 · 인용만 읽고, 모르는 모양은 자리 없음', () => {
  assert.deepEqual(anchorOf({ x: 0.5, y: 1 }), { x: 0.5, y: 1 });
  assert.equal(anchorOf({ x: 2, y: 0 }), null);
  assert.equal(anchorOf({ p: 2 }), null);
  assert.equal(anchorOf(null), null);
  assert.deepEqual(anchorOf({ quote: '첫 문단' }), { quote: '첫 문단' });
  assert.equal(
    (anchorOf({ quote: 'ㄱ'.repeat(500) }) as { quote: string }).quote.length,
    QUOTE_MAX,
  );
});

test('댓글 자리: 누른 곳은 상자 안의 비율, 고른 글자는 한 줄로', () => {
  const box = { left: 10, top: 20, width: 200, height: 100 };
  assert.deepEqual(pointIn(box, 110, 70), { x: 0.5, y: 0.5 });
  assert.deepEqual(pointIn(box, 0, 500), { x: 0, y: 1 });
  assert.equal(pointIn({ ...box, width: 0 }, 1, 1), null);
  assert.deepEqual(quoteOf('  둘째\n  문단 '), { quote: '둘째 문단' });
  assert.equal(quoteOf('   '), null);
});
