import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { DownloadPlace, GateDownloads } from './cdp-downloads';
import { CdpFilter, GateScope } from './cdp-filter';

// 브라우저 내려받기 (검색 S8 (b)): 관문이 자리를 정하고 이 일의 탭에서 시작한 것만 센다
describe('GateDownloads', () => {
  const place = new DownloadPlace('/var/moida/downloads', '/home/chrome/moida-downloads');

  test('Playwright의 설정은 관문의 자리로 바꿔 보내고, 연결이 열리면 먼저 자리를 정한다', () => {
    const downloads = new GateDownloads(place);
    const filter = new CdpFilter(new GateScope(['tab-1']), null, downloads);
    const relay = filter.fromClient(
      JSON.stringify({
        id: 3,
        method: 'Browser.setDownloadBehavior',
        params: {
          behavior: 'allowAndName',
          downloadPath: '/tmp/playwright-artifacts',
          browserContextId: 'c1',
        },
      }),
    );
    assert.deepEqual(JSON.parse(relay.up[0] ?? '{}'), {
      id: 3,
      method: 'Browser.setDownloadBehavior',
      params: {
        behavior: 'allowAndName',
        downloadPath: '/home/chrome/moida-downloads',
        eventsEnabled: true,
        browserContextId: 'c1',
      },
    });
    const [opening] = filter.opened();
    assert.equal(JSON.parse(opening ?? '{}').params.downloadPath, '/home/chrome/moida-downloads');
  });

  test('자리가 없으면 내려받기를 막는다', () => {
    const filter = new CdpFilter(new GateScope([]), null, new GateDownloads(null));
    assert.deepEqual(JSON.parse(filter.opened()[0] ?? '{}').params, { behavior: 'deny' });
  });

  test('이 일의 탭에서 시작한 내려받기만 세고, 다른 탭의 사건은 내려 보내지 않는다', () => {
    const downloads = new GateDownloads(place);
    const filter = new CdpFilter(new GateScope(['tab-1']), null, downloads);
    const event = (method: string, params: Record<string, unknown>) =>
      filter.fromUpstream(JSON.stringify({ method, params }));
    assert.equal(
      event('Browser.downloadWillBegin', {
        frameId: 'tab-1',
        guid: 'g1',
        suggestedFilename: '견적서.pdf',
      }).down.length,
      1,
    );
    assert.equal(
      event('Browser.downloadWillBegin', {
        frameId: 'tab-9',
        guid: 'g2',
        suggestedFilename: 'x.pdf',
      }).down.length,
      0,
      '다른 일의 탭',
    );
    event('Browser.downloadProgress', { guid: 'g1', state: 'inProgress' });
    assert.deepEqual(downloads.completed(), []);
    event('Browser.downloadProgress', { guid: 'g1', state: 'completed' });
    assert.equal(
      event('Browser.downloadProgress', { guid: 'g2', state: 'completed' }).down.length,
      0,
    );
    assert.deepEqual(
      downloads.completed().map((d) => [d.guid, d.suggested]),
      [['g1', '견적서.pdf']],
    );
  });
});
