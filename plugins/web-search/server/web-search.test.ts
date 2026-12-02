import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, test } from 'node:test';
import type { Actor, PluginSource, Work } from '../../../apps/server/src/plugin-api';
import { WebSearch } from './operations';
import { SearchGateway } from './search.gateway';
import { SearchLookup } from './search-lookup';
import { SearchQuery } from './search-query';

// 웹 검색 (Moida 2 찾기): 회사 응답을 테스트용 웹 서버(127.0.0.1)로 흉내 내고, 키가 머리글로만 가는지, 결과의 모양 · 등급 ·
// 피할 사이트 빼기, 검색어 거르기, 장부에 검색어 남기기, 일마다 · 하루 상한과 10분 기억을 본다

type Seen = { url: string; headers: IncomingMessage['headers'] };
const seen: Seen[] = [];
let server: Server;
let base: string;

const ANSWER = {
  web: {
    results: [
      {
        title: '공식 문서',
        url: 'https://docs.python.org/3/',
        description: '<b>파이썬</b> 문서',
        page_age: '2026-11-30T00:00:00',
      },
      { title: '블로그', url: 'https://someone.tistory.com/1', description: '후기' },
      { title: '막을 곳', url: 'https://spam.example.com/a', description: '광고' },
      { title: '주소 아님', url: 'javascript:alert(1)', description: 'x' },
    ],
  },
};

/** 작업 토큰처럼 runTask가 있는 요청자 */
const agent = (taskId: string) => ({ runTask: () => taskId }) as unknown as Actor;

/** 장부에 남긴 것을 모으는 일하는 자리 */
function work(notes: PluginSource[]): Work {
  return {
    noteSource: async (s: PluginSource) => {
      notes.push(s);
    },
  } as unknown as Work;
}

before(async () => {
  server = createServer((req, res) => {
    seen.push({ url: req.url ?? '', headers: req.headers });
    if (req.headers['x-subscription-token'] !== 'brave-key') {
      res.writeHead(401).end('{}');
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(ANSWER));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => new Promise<void>((resolve) => server.close(() => resolve())));

beforeEach(() => {
  SearchLookup.reset();
  seen.length = 0;
});

describe('web_search', () => {
  test('키는 머리글로만 가고, 결과에 등급이 붙고 피할 사이트 · 주소가 아닌 것은 빠진다. 검색어는 장부에', async () => {
    const lookup = new SearchLookup(new SearchGateway('brave-key', base), 10);
    const op = new WebSearch(lookup, ['example.com'], ['python.org']);
    const notes: PluginSource[] = [];
    const view = (
      await op.run(
        work(notes),
        agent('t1'),
        op.input({ query: '파이썬 문서', site: 'https://docs.python.org/3', fresh_days: 7 }),
      )
    ).toJSON();
    assert.equal(seen.length, 1);
    assert.ok(!seen[0]?.url.includes('brave-key'), '키는 주소에 없다');
    assert.match(
      String(seen[0]?.url),
      /q=%ED%8C%8C%EC%9D%B4%EC%8D%AC\+%EB%AC%B8%EC%84%9C\+site%3Adocs\.python\.org/,
    );
    assert.match(String(seen[0]?.url), /freshness=\d{4}-\d{2}-\d{2}to\d{4}-\d{2}-\d{2}/);
    assert.deepEqual(
      view.results.map((r) => [r.url, r.tier, r.trusted, r.date]),
      [
        ['https://docs.python.org/3/', 'official', true, '2026-11-30'],
        ['https://someone.tistory.com/1', 'community', false, null],
      ],
    );
    assert.equal(view.results[0]?.snippet, '파이썬 문서', '태그는 뺀다');
    assert.equal(view.dropped, 1, '피할 사이트 하나 (주소가 아닌 것은 응답을 읽을 때 빠진다)');
    assert.deepEqual(notes, [{ kind: 'query', query: '파이썬 문서 site:docs.python.org' }]);
  });

  test('같은 검색어는 10분 기억 (회사를 다시 부르지 않는다), 일마다 20번 · 하루 상한', async () => {
    const lookup = new SearchLookup(new SearchGateway('brave-key', base), 2);
    const op = new WebSearch(lookup, [], []);
    const ask = (q: string, task = 't2') => op.run(work([]), agent(task), op.input({ query: q }));
    await ask('a');
    await ask('a');
    assert.equal(seen.length, 1, '기억한 답');
    await ask('b');
    await assert.rejects(ask('c'), /오늘 웹 검색 한도\(2번\)/);
    SearchLookup.reset();
    const many = new WebSearch(new SearchLookup(new SearchGateway('brave-key', base), 100), [], []);
    for (let i = 0; i < SearchLookup.PER_TASK; i++)
      await many.run(work([]), agent('t3'), many.input({ query: `q${i}` }));
    await assert.rejects(
      many.run(work([]), agent('t3'), many.input({ query: 'more' })),
      /이 일의 검색 20번/,
    );
  });

  test('키가 없으면 거절 · 회사가 거절하면 상태만 알린다 · 작업 토큰이 아니면 거절', async () => {
    const none = new WebSearch(new SearchLookup(null, 10), [], []);
    await assert.rejects(none.run(work([]), agent('t4'), none.input({ query: 'x' })), /API 키/);
    const wrong = new WebSearch(new SearchLookup(new SearchGateway('wrong', base), 10), [], []);
    await assert.rejects(
      wrong.run(work([]), agent('t5'), wrong.input({ query: 'x' })),
      (e: Error) => /거절했어요: 401/.test(e.message) && !e.message.includes('wrong'),
    );
    const owner = { runTask: () => null } as unknown as Actor;
    await assert.rejects(
      none.run(work([]), owner, none.input({ query: 'x' })),
      /에이전트의 일에서만/,
    );
  });
});

describe('SearchQuery', () => {
  test('개인정보 · 비밀값 · 긴 문장은 보내지 않는다 (무엇이 막혔는지만 알린다)', () => {
    for (const [q, what] of [
      ['연락처 me@example.com', '메일 주소'],
      ['010-1234-5678 누구', '전화번호'],
      ['토큰 ghp_abcdefghijklmnop1234', '키 · 토큰'],
      ['내 비밀번호 찾기', '비밀번호'],
    ] as const)
      assert.throws(
        () => SearchQuery.check(q),
        (e: Error) => e.message.includes(what) && !e.message.includes(q),
      );
    assert.throws(() => SearchQuery.check(Array(40).fill('낱말').join(' ')), /짧게/);
    assert.equal(SearchQuery.check('  랄프톤   우승  '), '랄프톤 우승');
  });

  test('site와 도메인 목록', () => {
    assert.equal(SearchQuery.site('https://Docs.Python.org/3/'), 'docs.python.org');
    assert.equal(SearchQuery.site(''), null);
    assert.throws(() => SearchQuery.site('not a domain'), /도메인 하나/);
    assert.deepEqual(SearchQuery.domains('example.com\n잘못\nhttps://www.a.co.kr/x\n'), [
      'example.com',
      'www.a.co.kr',
    ]);
  });
});
