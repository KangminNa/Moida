import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isPhone } from './browser-push.ts';

test('휴대폰 · 태블릿인지 가른다. 데스크톱 Safari라고 말하는 iPad는 손가락 수로', () => {
  const mac =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15';
  assert.equal(isPhone('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 5), true);
  assert.equal(isPhone('Mozilla/5.0 (Linux; Android 15; Pixel 9) Chrome/140.0', 5), true);
  assert.equal(isPhone(mac, 5), true, 'iPad');
  assert.equal(isPhone(mac, 0), false, 'Mac');
  assert.equal(isPhone('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0', 10), false);
});
