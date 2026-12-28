import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { DeskWays } from './desk-ways';

const DAY = 24 * 3600 * 1000;
const file = () => join(mkdtempSync(join(tmpdir(), 'moida-ways-')), 'sub', 'hub-ways.json');

test('뒤에서 안 되는 앱: 다시 켜도 기억하고, 앱 이름과 키만 둔다', () => {
  const path = file();
  const ways = new DeskWays(path, () => 1000);
  let told = 0;
  ways.changed = () => told++;
  ways.fails('KakaoTalk');
  ways.deaf('slack', 'enter');
  ways.choose('kakaotalk', 'each');
  assert.equal(told, 3);
  const again = new DeskWays(path, () => 2000);
  assert.deepEqual([again.broken('KAKAOTALK'), again.asks('KAKAOTALK')], [true, true]);
  assert.deepEqual([again.broken('slack'), again.asks('slack')], [false, false]);
  assert.deepEqual(again.keys('Slack'), ['enter']);
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), {
    ways: [
      { app: 'KakaoTalk', front: 1000, keys: {}, ask: 'each' },
      { app: 'slack', front: null, keys: { enter: 1000 }, ask: 'never' },
    ],
  });
});

test('뒤에서 안 되는 앱: 14일이 지나면 다시 해 보고, 또 안 되면 고른 것은 그대로다', () => {
  let now = 0;
  const ways = new DeskWays(null, () => now);
  ways.fails('a');
  ways.choose('a', 'each');
  now = 13 * DAY;
  assert.equal(ways.broken('a'), true);
  now = 14 * DAY;
  assert.equal(ways.broken('a'), false);
  assert.equal(ways.view.items[0]?.old, true);
  ways.fails('a');
  assert.deepEqual([ways.broken('a'), ways.asks('a')], [true, true]);
});

test('뒤에서 안 되는 앱: 모르는 앱 · 값은 버리고 지울 수 있다. 깨진 파일은 빈 채로', () => {
  const ways = new DeskWays(null);
  ways.choose('a', 'each');
  assert.deepEqual(ways.view.items, []);
  ways.fails('a');
  ways.choose('a', 'always');
  assert.equal(ways.asks('a'), false);
  ways.choose('A', null);
  assert.deepEqual(ways.view.items, []);

  const path = join(mkdtempSync(join(tmpdir(), 'moida-ways-')), 'w.json');
  for (const raw of [
    '{',
    '{"ways":[{"app":1},null,{"app":"b","front":"x","keys":{},"ask":"never"}]}',
  ]) {
    writeFileSync(path, raw);
    assert.deepEqual(new DeskWays(path).view.items, []);
  }
});
