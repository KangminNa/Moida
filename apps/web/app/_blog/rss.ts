import { appPath } from './format.ts';
import type { PublicApp } from './types';

// RSS 2.0 한 벌 (앱 /<앱>/rss.xml). 글은 앱 표(feed를 선언한 공개하는 표)의 공개한 줄 20개, 처음 공개한 때의 최근 것부터
// (Moida 2 S5c, 서버 api/community/feed). 주소는 모두 전체 주소다. 연결을 확인한 도메인이 있는 앱은 그 도메인으로 적는다
// (스토어 3-0: 앱 도메인의 /rss.xml도 같은 피드).

/** 피드의 글 하나 (link는 전체 주소) */
export type RssItem = { title: string; link: string; publishedAt: string | null; summary: string };

/** XML 1.0에 넣을 수 없는 제어 문자 */
// biome-ignore lint/suspicious/noControlCharactersInRegex: 바로 이 글자들을 지우려는 식이다
const INVALID = /[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g;

const ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;',
};

function xml(text: string): string {
  return text.replace(INVALID, '').replace(/[&<>"']/g, (c) => ENTITIES[c] ?? c);
}

/** 앱의 바깥 주소 앞부분 (끝 / 없이): 연결을 확인한 도메인이면 https://<도메인>, 아니면 사이트 주소 + /<앱> */
export function appBase(app: Pick<PublicApp, 'slug' | 'url'>, site: string): string {
  return /^https?:\/\//.test(app.url) ? app.url.replace(/\/+$/, '') : `${site}${appPath(app.slug)}`;
}

function item(post: RssItem): string {
  return [
    '    <item>',
    `      <title>${xml(post.title)}</title>`,
    `      <link>${xml(post.link)}</link>`,
    `      <guid isPermaLink="true">${xml(post.link)}</guid>`,
    post.publishedAt ? `      <pubDate>${new Date(post.publishedAt).toUTCString()}</pubDate>` : '',
    `      <description>${xml(post.summary)}</description>`,
    '    </item>',
  ]
    .filter(Boolean)
    .join('\n');
}

/** 피드 응답. page: 이 피드가 가리키는 화면의 전체 주소, self: 피드 자신의 전체 주소 */
export function rssResponse(feed: {
  title: string;
  description: string;
  page: string;
  self: string;
  items: readonly RssItem[];
}): Response {
  const body = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    '  <channel>',
    `    <title>${xml(feed.title)}</title>`,
    `    <link>${xml(feed.page)}</link>`,
    `    <description>${xml(feed.description)}</description>`,
    '    <language>ko</language>',
    `    <atom:link href="${xml(feed.self)}" rel="self" type="application/rss+xml"/>`,
    ...feed.items.map((p) => item(p)),
    '  </channel>',
    '</rss>',
    '',
  ].join('\n');
  return new Response(body, {
    headers: {
      'Content-Type': 'application/rss+xml; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
    },
  });
}
