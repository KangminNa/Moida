import assert from 'node:assert/strict';
import { test } from 'node:test';
import { screenHereOf } from './screen-site';
import type { SiteRow } from './tables';

// "이 화면에서 해 줘" (B3): browser_job이 이어 갈 탭을 주는 규칙

const TAB = 'a'.repeat(32);
const site = { id: 'site-1', origins: ['https://shop.example.com'] } as unknown as SiteRow;
const ref = (over: Record<string, unknown> = {}) => ({
  kind: 'screen',
  id: 'site-1',
  tab: TAB,
  url: 'https://shop.example.com/cart',
  ...over,
});

test('이 사이트를 가리키는 이 화면 참조면 그 탭', () => {
  assert.deepEqual(screenHereOf({ refs: [ref()] }, site), {
    tab: TAB,
    url: 'https://shop.example.com/cart',
  });
});

test('다른 사이트 · 출처 밖 주소 · 맞지 않는 탭 id · 사이트 없음이면 null (새 탭에서)', () => {
  assert.equal(screenHereOf({ refs: [ref({ id: 'site-2' })] }, site), null);
  assert.equal(screenHereOf({ refs: [ref({ url: 'https://evil.example/' })] }, site), null);
  assert.equal(screenHereOf({ refs: [ref({ tab: '../x' })] }, site), null);
  assert.equal(screenHereOf({ refs: [ref()] }, null), null);
  assert.equal(
    screenHereOf({ refs: [{ kind: 'url', url: 'https://shop.example.com/' }] }, site),
    null,
  );
  assert.equal(screenHereOf(null, site), null);
});
