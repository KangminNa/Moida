import assert from 'node:assert/strict';
import { test } from 'node:test';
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
