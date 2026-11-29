import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sourceLinks } from './intro-source.ts';

test('GitHub 저장소 주소면 clone 주소와 문서 링크를 만든다 (끝의 / 와 .git은 뗀다)', () => {
  const links = sourceLinks('https://github.com/me/moida.git/');
  assert.ok(links);
  assert.equal(links.repo, 'https://github.com/me/moida');
  assert.equal(links.label, 'github.com/me/moida');
  assert.equal(links.clone, 'https://github.com/me/moida.git');
  assert.equal(
    links.docs?.('기획서.md'),
    'https://github.com/me/moida/blob/main/docs/%EA%B8%B0%ED%9A%8D%EC%84%9C.md',
  );
});

test('GitHub가 아닌 저장소는 문서 링크 없이 저장소 주소만', () => {
  const links = sourceLinks('https://git.example.com/team/moida');
  assert.ok(links);
  assert.equal(links.clone, 'https://git.example.com/team/moida');
  assert.equal(links.docs, null);
  // GitHub라도 저장소가 아닌 주소(사용자 · 조직 첫 화면)는 문서 링크를 만들지 않는다
  assert.equal(sourceLinks('https://github.com/me')?.docs, null);
});

test('비었거나 https가 아니거나 ?·#가 붙은 주소는 링크를 만들지 않는다', () => {
  assert.equal(sourceLinks(null), null);
  assert.equal(sourceLinks(''), null);
  assert.equal(sourceLinks('http://github.com/me/moida'), null);
  assert.equal(sourceLinks('javascript:alert(1)'), null);
  assert.equal(sourceLinks('https://github.com/me/moida?tab=1'), null);
  assert.equal(sourceLinks('not a url'), null);
});
