import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { type BrowserCookie, JobCookies } from './job-cookies';

describe('일의 컨텍스트에 넣을 쿠키 (JobCookies, B5)', () => {
  const c = (name: string, domain: string, extra: Partial<BrowserCookie> = {}): BrowserCookie => ({
    name,
    value: 'v',
    domain,
    path: '/',
    ...extra,
  });
  const names = (origins: string[]) =>
    (
      JobCookies.pick(
        [
          c('host', 'blog.naver.com'),
          c('parent', '.naver.com'),
          c('sibling', 'nid.naver.com'),
          c('other', '.kakao.com'),
          c('lookalike', 'evilnaver.com'),
        ],
        origins,
      ) as { name: string }[]
    ).map((x) => x.name);

  test('출처 하나면 그 호스트와 상위 도메인의 쿠키만', () => {
    assert.deepEqual(names(['https://blog.naver.com']), ['host', 'parent']);
  });

  test('와일드카드 출처면 그 도메인 아래 쿠키 모두, 닮은 이름 · 다른 사이트는 빼고', () => {
    assert.deepEqual(names(['https://*.naver.com']), ['host', 'parent', 'sibling']);
  });

  test('세션 쿠키는 만료 없이, 만료 있는 쿠키는 그대로 넘긴다', () => {
    const [session, kept] = JobCookies.pick(
      [c('s', 'a.example', { session: true, expires: -1 }), c('k', 'a.example', { expires: 99 })],
      ['https://a.example'],
    ) as { expires?: number }[];
    assert.equal(session?.expires, undefined);
    assert.equal(kept?.expires, 99);
  });
});
