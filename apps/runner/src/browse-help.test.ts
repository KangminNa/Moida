import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { BrowseHelp } from './browse-help';
import { BrowseJob } from './browse-job';
import { type BrowserPages, BrowserTab } from './browser-page';
import { Json } from './json';

// 이 화면에서 해 줘 (B3, 2026-12-05): 서버가 알린 탭(here)이 아직 있고 사이트의 출처면 그 탭에서, 아니면 새 탭 + 알림
const SITE = {
  id: 's1',
  version: 1,
  name: '가게',
  start_url: 'https://shop.example',
  origins: ['https://shop.example'],
};
const job = (here: unknown) => BrowseJob.from(Json.of({ mode: 'site', site: SITE, here }));
const tab = (id: string, url: string) => new BrowserTab(id, url, '', '');
const pages = {} as BrowserPages;
const signal = new AbortController().signal;

describe('이 화면의 탭 (러너)', () => {
  test('가리킨 탭이 있고 출처가 맞으면 그 탭을 쓴다', async () => {
    const tabs = [tab('T1', 'https://other.example'), tab('T2', 'https://shop.example/cart')];
    const got = await BrowseHelp.reuse(
      pages,
      tabs,
      job({ tab_id: 'T2', page_url: 'https://shop.example/cart' }),
      null,
      signal,
    );
    assert.deepEqual(got, { keep: 'T2', url: null, missed: false });
  });

  test('탭이 없거나 다른 사이트로 옮겼으면 새 탭 (missed), here가 없으면 알리지 않는다', async () => {
    const here = { tab_id: 'T2', page_url: 'https://shop.example/cart' };
    const moved = [tab('T2', 'https://evil.example')];
    assert.deepEqual(await BrowseHelp.reuse(pages, moved, job(here), null, signal), {
      keep: null,
      url: null,
      missed: true,
    });
    assert.deepEqual(await BrowseHelp.reuse(pages, [], job(here), null, signal), {
      keep: null,
      url: null,
      missed: true,
    });
    assert.deepEqual(await BrowseHelp.reuse(pages, moved, job(null), null, signal), {
      keep: null,
      url: null,
      missed: false,
    });
  });
});
