import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, test } from 'node:test';
import { IntegrationExec } from './integration-exec';
import { OriginRule } from './origin-rule';
import { TestChromium } from './testing/test-chromium';

// 허용 출처의 와일드카드 (2026-11-29): https://*.등록도메인은 그 아래 하위 도메인만. 공용 도메인 · 최상위는 받지 않는다

describe('OriginRule', () => {
  test('모양: 정확한 출처 · https 하위 도메인 와일드카드만, 공개 접미사 · 공용 호스팅 · 최상위 · http 와일드카드는 거절', () => {
    for (const ok of [
      'https://blog.example',
      'http://127.0.0.1:8080',
      'https://*.cdninstagram.com',
      'https://*.img.example.co.kr',
    ])
      assert.equal(OriginRule.problem(ok), null, ok);
    for (const bad of [
      'https://*.com',
      'https://*.co.kr',
      'https://*.github.io',
      'https://*.amazonaws.com',
      'http://*.cdninstagram.com',
      'https://*.cdninstagram.com:8443',
      'https://a.*.cdninstagram.com',
      '*.cdninstagram.com',
      'https://*',
      'https://blog.example/path',
    ])
      assert.notEqual(OriginRule.problem(bad), null, bad);
  });

  test('허락: 와일드카드는 하위 도메인만 (도메인 자신 · 비슷한 이름 · 다른 포트 · http는 아님)', () => {
    const list = ['https://www.instagram.com', 'https://*.cdninstagram.com'];
    for (const url of [
      'https://www.instagram.com/explore/tags/cafe',
      'https://static.cdninstagram.com/rsrc.php/x.js',
      'https://scontent-ssn1-1.cdninstagram.com/v/a.jpg',
    ])
      assert.equal(OriginRule.allows(list, url), true, url);
    for (const url of [
      'https://cdninstagram.com/x',
      'https://evilcdninstagram.com/x',
      'https://static.cdninstagram.com.evil.example/x',
      'http://static.cdninstagram.com/x',
      'https://static.cdninstagram.com:8443/x',
      'https://instagram.com/x',
      'not a url',
    ])
      assert.equal(OriginRule.allows(list, url), false, url);
  });

  test('덮기: 와일드카드 한 줄이 막힌 출처를 덮는지 (AI가 적은 와일드카드 ∩ 이 일에서 막힌 출처)', () => {
    assert.equal(
      OriginRule.covers('https://*.cdninstagram.com', 'https://static.cdninstagram.com'),
      true,
    );
    assert.equal(OriginRule.covers('https://*.cdninstagram.com', 'https://evil.example'), false);
    assert.equal(OriginRule.covers('https://cdn.example', 'https://cdn.example'), true);
    assert.equal(OriginRule.covers('https://cdn.example', 'https://a.cdn.example'), false);
  });
});

// Playwright MCP --allowed-origins는 줄마다 originOrHostGlob(new URL(줄).origin + '/**')로 context.route를 건다.
// 같은 무늬를 진짜 Chromium의 요청에 걸어, 와일드카드가 하위 도메인만 통과시키고 다른 등록 도메인은 막는지 OriginRule과 맞춰 본다
describe('와일드카드 허용 출처 (실제 Chromium)', { skip: TestChromium.skip }, () => {
  test('https://*.도메인 무늬는 하위 도메인 요청만 통과시키고, OriginRule과 같은 답이다', async () => {
    const { chromium } = createRequire(__filename)(IntegrationExec.playwrightCore()) as {
      chromium: {
        launch(o: object): Promise<{
          newContext(): Promise<{
            route(glob: string, fn: (r: RouteLike) => unknown): Promise<void>;
            newPage(): Promise<{
              goto(url: string): Promise<unknown>;
              evaluate<T>(fn: (urls: string[]) => Promise<T>, arg: string[]): Promise<T>;
            }>;
          }>;
          close(): Promise<void>;
        }>;
      };
    };
    type RouteLike = {
      abort(code: string): Promise<void>;
      fulfill(o: object): Promise<void>;
      request(): { url(): string };
    };
    const browser = await chromium.launch({
      executablePath: TestChromium.PATH,
      args: ['--no-sandbox'],
    });
    try {
      const context = await browser.newContext();
      const allowed = ['https://page.example', 'https://*.cdninstagram.com'];
      const reached: string[] = [];
      // MCP와 같은 순서: 모두 막고, 허용 줄마다 통과 (나중에 건 것이 먼저). 통과한 요청은 바깥 대신 여기서 답한다
      await context.route('**', (r) => r.abort('blockedbyclient'));
      for (const origin of allowed)
        await context.route(`${new URL(origin).origin}/**`, (r) => {
          reached.push(r.request().url());
          return r.fulfill({
            status: 200,
            body: '<!doctype html><p>ok</p>',
            headers: { 'access-control-allow-origin': '*' },
          });
        });
      const page = await context.newPage();
      await page.goto('https://page.example/');
      const urls = [
        'https://static.cdninstagram.com/a.js',
        'https://scontent-ssn1-1.cdninstagram.com/b.jpg',
        'https://cdninstagram.com/c',
        'https://static.cdninstagram.com.evil.example/d',
        'https://evil.example/e',
      ];
      const got = await page.evaluate(
        (list) =>
          Promise.all(
            list.map((u) =>
              fetch(u).then(
                () => true,
                () => false,
              ),
            ),
          ),
        urls,
      );
      assert.deepEqual(got, [true, true, false, false, false]);
      assert.deepEqual(
        urls.map((u) => OriginRule.allows(allowed, u)),
        got,
        'Playwright 무늬와 OriginRule이 같은 답',
      );
      assert.ok(!reached.some((u) => u.includes('evil')));
    } finally {
      await browser.close();
    }
  });
});
