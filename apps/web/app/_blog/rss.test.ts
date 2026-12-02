import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { appBase, rssResponse } from './rss.ts';
import type { PublicApp } from './types.ts';

// 앱의 RSS 피드 (Moida 2 S5c: 앱 표의 공개한 줄): 주소는 전체 주소, 연결을 확인한 도메인이 있는 앱은 그 도메인으로 (스토어 3-0)

const SITE = 'https://moida.example';
const app = (slug: string, url: string) => ({ slug, url }) as unknown as PublicApp;
const item = (fields: Partial<Record<string, unknown>>) => ({
  title: '첫 글',
  link: `${SITE}/blog/?id=1`,
  publishedAt: '2026-11-29T00:00:00Z' as string | null,
  summary: '',
  ...fields,
});

describe('appBase', () => {
  test('확인한 도메인이 있는 앱은 그 도메인, 아니면 사이트 주소 + /<앱>', () => {
    assert.equal(appBase(app('cafe', 'https://cafe.example/'), SITE), 'https://cafe.example');
    assert.equal(appBase(app('cafe', '/cafe'), SITE), `${SITE}/cafe`);
  });
});

describe('rssResponse', () => {
  test('제목 · 요약의 XML 글자를 바꾸고 XML에 넣을 수 없는 제어 문자를 지운다', async () => {
    const res = rssResponse({
      title: 'A & B <피드>',
      description: '"설명"',
      page: `${SITE}/blog`,
      self: `${SITE}/blog/rss.xml`,
      items: [
        item({
          title: '<script>x</script>\u0001',
          summary: "it's",
          link: `${SITE}/blog/?id=1&b=2`,
        }),
      ],
    });
    assert.equal(res.headers.get('Content-Type'), 'application/rss+xml; charset=utf-8');
    const body = await res.text();
    assert.ok(body.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
    assert.match(body, /<title>A &amp; B &lt;피드&gt;<\/title>/);
    assert.match(body, /<title>&lt;script&gt;x&lt;\/script&gt;<\/title>/);
    assert.match(body, /<description>it&apos;s<\/description>/);
    assert.match(body, /<link>https:\/\/moida\.example\/blog\/\?id=1&amp;b=2<\/link>/);
    assert.equal(body.includes('\u0001'), false);
    assert.equal(body.includes('<script>'), false);
  });

  test('공개한 때가 없는 글은 pubDate를 싣지 않는다', async () => {
    const res = rssResponse({
      title: 't',
      description: 'd',
      page: SITE,
      self: `${SITE}/rss.xml`,
      items: [item({ publishedAt: null })],
    });
    assert.equal((await res.text()).includes('<pubDate>'), false);
  });
});
