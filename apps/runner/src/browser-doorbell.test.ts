import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { BrowserDoorbell } from './browser-doorbell';

describe('BrowserDoorbell', () => {
  test('waiting에 있다고 한 고리만 깨운다', async () => {
    const bell = new BrowserDoorbell(10_000);
    const stop = new AbortController();
    const woke: string[] = [];
    const clicks = bell.wait('clicks', stop.signal).then(() => woke.push('clicks'));
    const runs = bell.wait('runs', stop.signal).then(() => woke.push('runs'));
    bell.ring({ clicks: false, logins: false, runs: true });
    await runs;
    assert.deepEqual(woke, ['runs']);
    stop.abort();
    await clicks;
    assert.deepEqual(woke, ['runs', 'clicks'], '멈추면 기다리던 고리도 끝난다');
  });

  test('기다리기 전에 울리면 다음 기다림이 바로 끝나고, 한 번만', async () => {
    const bell = new BrowserDoorbell(30);
    const stop = new AbortController();
    bell.ring({ clicks: false, logins: true, runs: false });
    const started = Date.now();
    await bell.wait('logins', stop.signal);
    assert.ok(Date.now() - started < 20);
    await bell.wait('logins', stop.signal);
    assert.ok(Date.now() - started >= 25, '두 번째는 울리지 않아 간격만큼 기다린다');
  });

  test('옛 서버(waiting 없음)면 모두 깨운다', async () => {
    const bell = new BrowserDoorbell(10_000);
    const stop = new AbortController();
    const all = Promise.all(BrowserDoorbell.KINDS.map((k) => bell.wait(k, stop.signal)));
    bell.ring(null);
    await all;
  });
});
