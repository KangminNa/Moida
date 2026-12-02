import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { fallbackOf } from './app-fallback.ts';

// 정적 앱의 검색용 기본 HTML (2026-11-25, docs/스토어.md 14장 A3)

describe('fallbackOf', () => {
  test('앱 이름 · 설명과 페이지 링크, 안전하지 않은 주소는 링크로 걸지 않는다', () => {
    const html = fallbackOf({
      app: { name: '빵집 <가게>', description: '동네 빵집' },
      pages: [
        { title: '지도', url: '/pages/map/', excerpt: '오는 길' },
        { title: '나쁜 글', url: 'javascript:alert(1)' },
      ],
    });
    assert.match(html, /<h1>빵집 &lt;가게&gt;<\/h1><p>동네 빵집<\/p>/);
    assert.match(html, /<a href="\/pages\/map\/">지도<\/a><p>오는 길<\/p>/);
    assert.match(html, /<li>나쁜 글<\/li>/);
    assert.doesNotMatch(html, /javascript:/);
  });

  test('실을 것이 없으면 빈 글', () => {
    assert.equal(fallbackOf({}), '');
  });
});
