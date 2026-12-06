import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { BrowserPages, BrowserTab } from './browser-page';
import { BrowserStop } from './browser-stop';
import type { HelpCalls } from './help-calls';
import { ToolRefused } from './mcp-client';
import type { MoidaServer } from './moida-server';
import { StopHold } from './stop-hold';

// 막힌 출처 (2026-11-29): AI가 적은 출처 가운데 이 일에서 실제로 막힌 것만 결재에 싣는다.
// AI의 말만으로(막히지 않은 출처) 허용 출처를 넓히지 않는다.

const PAGE = 'https://www.instagram.com/explore/tags/cafe/';
const stopOf = (origins: string[]) =>
  BrowserStop.of({ stop: 'origins', page_url: PAGE, origins, note: '해시태그 화면이 비었어요' });

function holdWith(needed: (origins: readonly string[]) => Promise<unknown>) {
  const sent: (readonly string[])[] = [];
  const server = {
    origins: {
      needed: async (_task: string, _page: string, origins: readonly string[]) => {
        sent.push(origins);
        return needed(origins);
      },
    },
  } as unknown as MoidaServer;
  return { hold: new StopHold(server, {} as BrowserPages, 'task-1'), sent };
}

describe('같이 하기 붙잡기 (StopHold.help, 2026-11-30)', () => {
  const stop = BrowserStop.of({
    stop: 'help',
    page_url: 'https://blog.example/write',
    reason: '발행 버튼이 안 보여요',
    ask: '분류를 골라 주세요',
  });
  const tab = { id: 'tab-9', url: 'https://blog.example/write', title: '글쓰기' } as BrowserTab;
  const pages = { shot: async () => 'aGk=' } as unknown as BrowserPages;

  test('그 탭의 화면 · 까닭 · 물음을 러너의 도구로 남기고 같이 하기 결재를 준비한다', async () => {
    const sent: unknown[] = [];
    const helps = {
      needed: async (task: string, page: unknown) => {
        sent.push([task, page]);
        return { siteId: 'site-1', siteVersion: 4, siteName: 'blog.example', helpId: 'help-1' };
      },
    } as unknown as HelpCalls;
    const hold = new StopHold({} as MoidaServer, pages, 'task-1', '', undefined, helps);
    const held = await hold.any(stop, tab, new AbortController().signal, [], async () => new Map());
    assert.ok('approval' in held, JSON.stringify(held));
    assert.deepEqual(sent, [
      [
        'task-1',
        {
          url: 'https://blog.example/write',
          title: '글쓰기',
          image: 'aGk=',
          tabId: 'tab-9',
          reason: '발행 버튼이 안 보여요',
          ask: '분류를 골라 주세요',
        },
      ],
    ]);
    assert.deepEqual(
      [
        held.approval.action,
        held.approval.targetKind,
        held.approval.targetId,
        held.approval.requestId,
      ],
      ['browser.site.help', 'browser_site', 'site-1', 'browser-help:help-1'],
    );
    assert.equal(held.approval.note, '같이 하기: 발행 버튼이 안 보여요 · 물음: 분류를 골라 주세요');
  });

  test('탭을 못 찾거나 서버가 거절하면 실패로 끝낼 까닭', async () => {
    const refused = {
      needed: async () => {
        throw new ToolRefused('rule', '둘러보기는 없앴어요. 사이트를 골라 맡겨요');
      },
    } as unknown as HelpCalls;
    const hold = new StopHold({} as MoidaServer, pages, 'task-1', '', undefined, refused);
    const signal = new AbortController().signal;
    const noTab = await hold.help(stop, null, signal);
    assert.ok('error' in noTab && /탭을 찾지 못했어요/.test(noTab.error));
    const denied = await hold.help(stop, tab, signal);
    assert.ok('error' in denied && /같이 하기를 남기지 못했어요/.test(denied.error));
  });
});

describe('막힌 출처 붙잡기 (StopHold.origins)', () => {
  test('실제로 막힌 출처만 보내고 허용 출처 더하기 결재를 준비한다', async () => {
    const { hold, sent } = holdWith(async (origins) => ({
      siteId: 'site-1',
      siteVersion: 3,
      siteName: 'www.instagram.com',
      origins: [...origins],
    }));
    const blocked = new Map([
      ['https://static.cdninstagram.com', 12],
      ['https://connect.facebook.net', 2],
    ]);
    const held = await hold.origins(
      stopOf(['https://static.cdninstagram.com', 'https://evil.example']),
      blocked,
    );
    assert.deepEqual(sent, [['https://static.cdninstagram.com']], '막히지 않은 출처는 빼고 보낸다');
    assert.ok('approval' in held, JSON.stringify(held));
    assert.deepEqual(
      [
        held.approval.action,
        held.approval.targetKind,
        held.approval.targetId,
        held.approval.targetVersion,
      ],
      ['browser.site.origins', 'browser_site', 'site-1', 3],
    );
    assert.match(held.approval.note, /static\.cdninstagram\.com/);
    assert.match(held.approval.note, /해시태그 화면이 비었어요/);
  });

  test('와일드카드(https://*.도메인)는 그 아래에서 실제로 막힌 출처가 있을 때만 보낸다 (2026-11-29)', async () => {
    const { hold, sent } = holdWith(async (origins) => ({
      siteId: 'site-1',
      siteVersion: 3,
      siteName: 'www.instagram.com',
      origins: [...origins],
    }));
    await hold.origins(
      stopOf(['https://*.cdninstagram.com', 'https://*.fbcdn.net']),
      new Map([
        ['https://static.cdninstagram.com', 12],
        ['https://scontent-ssn1-1.cdninstagram.com', 30],
      ]),
    );
    assert.deepEqual(sent, [['https://*.cdninstagram.com']]);
    assert.throws(
      () => stopOf(['https://*.com']),
      /https:\/\/\*\.도메인/,
      '최상위 와일드카드는 멈춤 파일에서부터 받지 않는다',
    );
  });

  test('막힌 이동 · 파일을 같은 회사 도메인끼리 와일드카드로 묶고, 카드에 실제로 막힌 주소를 함께 적는다 (2026-11-30)', async () => {
    const { hold, sent } = holdWith(async (origins) => ({
      siteId: 'site-1',
      siteVersion: 3,
      siteName: 'naver',
      origins: [...origins],
    }));
    const held = await hold.origins(
      BrowserStop.of({
        stop: 'origins',
        page_url: 'https://map.naver.com/p/search',
        origins: ['https://map.naver.com', 'https://*.pstatic.net'],
        note: '지도가 막혔어요',
      }),
      new Map([
        ['https://map.naver.com', 1],
        ['https://s.pstatic.net', 9],
        ['https://ssl.pstatic.net', 4],
        ['https://ads.example', 2],
      ]),
      ['https://blog.naver.com'],
    );
    assert.deepEqual(sent, [['https://*.naver.com', 'https://*.pstatic.net']]);
    assert.ok('approval' in held, JSON.stringify(held));
    assert.match(
      held.approval.note,
      /naver에 https:\/\/\*\.naver\.com, https:\/\/\*\.pstatic\.net ← 막힌 주소 map\.naver\.com, s\.pstatic\.net, ssl\.pstatic\.net/,
    );
    assert.doesNotMatch(held.approval.note, /ads\.example/, 'AI가 적지 않은 출처는 싣지 않는다');
  });

  test('겹치는 것이 없으면 서버에 묻지 않고 실패로, 막혔던 출처를 알린다', async () => {
    const { hold, sent } = holdWith(async () => {
      throw new Error('부르지 않는다');
    });
    const held = await hold.origins(
      stopOf(['https://evil.example']),
      new Map([['https://static.cdninstagram.com', 4]]),
    );
    assert.deepEqual(sent, []);
    assert.ok('error' in held);
    assert.match(held.error, /막히지 않은 출처라 더하지 않아요: https:\/\/evil\.example/);
    assert.match(held.error, /static\.cdninstagram\.com/);
  });

  test('서버가 거절하면(10개 넘음 등) 그 까닭으로 실패', async () => {
    const { hold } = holdWith(async () => {
      throw new ToolRefused('rule', '허용 출처는 10개까지예요');
    });
    const held = await hold.origins(
      stopOf(['https://static.cdninstagram.com']),
      new Map([['https://static.cdninstagram.com', 1]]),
    );
    assert.ok('error' in held);
    assert.match(held.error, /10개까지/);
  });
});
