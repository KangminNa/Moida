import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { appBase, postUrl, rssResponse } from './rss.ts';
import type { PostSummary, PublicApp } from './types.ts';

// RSS 피드 (사이트 · 앱 · 메뉴): 글 주소는 전체 주소, 연결을 확인한 도메인이 있는 앱은 그 도메인으로 (스토어 3-0)

const SITE = 'https://moida.example';
const app = (slug: string, url: string) => ({ slug, url }) as unknown as PublicApp;
const post = (fields: Partial<Record<string, unknown>>) =>
  ({
    slug: '첫-글',
    title: '첫 글',
    excerpt: '',
    tags: [],
    publishedAt: '2026-11-29T00:00:00Z',
    app: null,
    ...fields,
  }) as unknown as PostSummary;

describe('appBase · postUrl', () => {
  test('확인한 도메인이 있는 앱은 그 도메인, 아니면 사이트 주소 + /<앱>', () => {
    assert.equal(appBase(app('cafe', 'https://cafe.example/'), SITE), 'https://cafe.example');
    assert.equal(appBase(app('cafe', '/cafe'), SITE), `${SITE}/cafe`);
  });

  test('글 주소는 든 앱 아래, 한글 주소는 인코딩한다. 앱을 모르면 사이트의 고정 주소', () => {
    const apps = [app('cafe', 'https://cafe.example'), app('blog', '/blog')];
    assert.equal(
      postUrl(post({ app: { slug: 'cafe' } }), SITE, apps),
      `https://cafe.example/posts/${encodeURIComponent('첫-글')}`,
    );
    assert.equal(
      postUrl(post({ app: { slug: 'blog' } }), SITE, apps),
      `${SITE}/blog/posts/${encodeURIComponent('첫-글')}`,
    );
    assert.equal(
      postUrl(post({ app: null }), SITE, apps),
      `${SITE}/posts/${encodeURIComponent('첫-글')}`,
    );
    assert.equal(
      postUrl(post({ app: { slug: 'hidden' } }), SITE, apps),
      `${SITE}/hidden/posts/${encodeURIComponent('첫-글')}`,
      '공개 목록에 없는 앱은 경로로',
    );
  });
});

describe('rssResponse', () => {
  test('제목 · 요약 · 태그의 XML 글자를 바꾸고 XML에 넣을 수 없는 제어 문자를 지운다', async () => {
    const res = rssResponse({
      title: 'A & B <피드>',
      description: '"설명"',
      page: `${SITE}/blog`,
      self: `${SITE}/blog/rss.xml`,
      posts: [post({ title: '<script>x</script>\u0001', excerpt: "it's", tags: ['a&b'] })],
      link: () => `${SITE}/blog/posts/1?a=1&b=2`,
    });
    assert.equal(res.headers.get('Content-Type'), 'application/rss+xml; charset=utf-8');
    const body = await res.text();
    assert.ok(body.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
    assert.match(body, /<title>A &amp; B &lt;피드&gt;<\/title>/);
    assert.match(body, /<title>&lt;script&gt;x&lt;\/script&gt;<\/title>/);
    assert.match(body, /<description>it&apos;s<\/description>/);
    assert.match(body, /<category>a&amp;b<\/category>/);
    assert.match(body, /<link>https:\/\/moida\.example\/blog\/posts\/1\?a=1&amp;b=2<\/link>/);
    assert.equal(body.includes('\u0001'), false);
    assert.equal(body.includes('<script>'), false);
  });

  test('발행 시각이 없는 글은 pubDate를 싣지 않는다', async () => {
    const res = rssResponse({
      title: 't',
      description: 'd',
      page: SITE,
      self: `${SITE}/rss.xml`,
      posts: [post({ publishedAt: null })],
      link: () => SITE,
    });
    assert.equal((await res.text()).includes('<pubDate>'), false);
  });
});
