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
  ways.fails('KakaoTalk');
  ways.deaf('slack', 'enter');
  const again = new DeskWays(path, () => 2000);
  assert.deepEqual([again.broken('KAKAOTALK'), again.broken('slack')], [true, false]);
  assert.deepEqual(again.keys('Slack'), ['enter']);
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), {
    ways: [
      { app: 'slack', front: null, keys: { enter: 1000 } },
      { app: 'KakaoTalk', front: 1000, keys: {} },
    ],
  });
});

test('뒤에서 안 되는 앱: 14일이 지나면 다시 해 본다', () => {
  let now = 0;
  const ways = new DeskWays(null, () => now);
  ways.fails('a');
  now = 13 * DAY;
  assert.equal(ways.broken('a'), true);
  now = 14 * DAY;
  assert.equal(ways.broken('a'), false);
  ways.fails('a');
  assert.equal(ways.broken('a'), true);
});

test('뒤에서 안 되는 앱: 앞 버전의 파일(ask가 있다)은 읽고, 깨진 것은 버린다', () => {
  const path = file();
  new DeskWays(path).fails('x');
  const read = (raw: string) => {
    writeFileSync(path, raw);
    return new DeskWays(path, () => 2);
  };
  assert.equal(read('{"ways":[{"app":"b","front":1,"keys":{},"ask":"each"}]}').broken('b'), true);
  assert.equal(read('{').broken('b'), false);
  assert.equal(
    read('{"ways":[{"app":1},null,{"app":"b","front":"x","keys":{}}]}').broken('b'),
    false,
  );
});
