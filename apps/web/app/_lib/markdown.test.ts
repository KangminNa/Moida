import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderMarkdown } from './markdown.ts';

test('글의 바깥 주소 링크는 새 탭 · noopener noreferrer, 사이트 안 주소는 같은 탭 (웹 UX U3)', () => {
  const html = renderMarkdown(
    '[밖](https://example.com/a) · [안](/m/notes) · [평문](http://example.org)',
  );
  assert.match(
    html,
    /<a href="https:\/\/example\.com\/a" target="_blank" rel="noopener noreferrer">밖<\/a>/,
  );
  assert.match(html, /<a href="\/m\/notes">안<\/a>/);
  assert.match(
    html,
    /<a href="http:\/\/example\.org" target="_blank" rel="noopener noreferrer">평문<\/a>/,
  );
});

test('거르기는 그대로: javascript: 링크는 주소가 지워지고 새 탭도 붙지 않는다', () => {
  const html = renderMarkdown('[x](javascript:alert(1))');
  assert.doesNotMatch(html, /javascript:/);
  assert.doesNotMatch(html, /target=/);
});

test('회원이 쓴 글(ugc)의 바깥 링크에는 nofollow ugc를 더한다 (스토어 3-2)', () => {
  const html = renderMarkdown('[밖](https://example.com/a) [안](/t/1)', { ugc: true });
  assert.match(
    html,
    /<a href="https:\/\/example\.com\/a" target="_blank" rel="nofollow ugc noopener noreferrer">밖<\/a>/,
  );
  assert.match(html, /<a href="\/t\/1">안<\/a>/);
  assert.match(renderMarkdown('[밖](https://example.com)'), /rel="noopener noreferrer"/);
});

test('바깥 그림은 보는 것만으로 요청이 가지 않게 링크로, 이 사이트의 그림은 그대로', () => {
  assert.match(
    renderMarkdown('![영수증](https://evil.example/p?d=1)'),
    /<a href="https:\/\/evil\.example\/p\?d=1" target="_blank" rel="noopener noreferrer">영수증<\/a>/,
  );
  for (const src of ['//evil.example/p', 'http:evil.example/p'])
    assert.doesNotMatch(renderMarkdown(`![x](${src})`), /<img[^>]+evil\.example/, src);
  assert.match(
    renderMarkdown('![그림](/api/outputs/1)'),
    /<img src="\/api\/outputs\/1" alt="그림">/,
  );
});
