import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { BrowserPages } from './browser-page';
import { BrowserStop } from './browser-stop';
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
