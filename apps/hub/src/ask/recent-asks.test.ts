import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { RecentAsks } from './recent-asks';

test('최근에 시킨 말: 새것부터 겹치지 않게 남고, 앱을 다시 켜도 있고, 로그아웃하면 없다', () => {
  const home = mkdtempSync(join(tmpdir(), 'moida-asks-'));
  let seen: readonly string[] = [];
  const asks = new RecentAsks(home, (v) => {
    seen = v.items;
  });
  for (const text of ['메일 정리', ' 회의록 쓰기 ', '메일 정리']) asks.add(text);
  assert.deepEqual(seen, ['메일 정리', '회의록 쓰기']);

  // 긴 글과 비밀값이 든 말은 남기지 않는다
  asks.add('가'.repeat(RecentAsks.TEXT_MAX + 1));
  asks.add(`이 키로 해 줘 ghp_${'a1B2c3D4e5'.repeat(4).slice(0, 36)}`);
  assert.equal(seen.length, 2);

  let again: readonly string[] = [];
  const next = new RecentAsks(home, (v) => {
    again = v.items;
  });
  assert.deepEqual(again, seen);
  for (let i = 0; i < 20; i++) next.add(`일 ${i}`);
  assert.equal(again.length, RecentAsks.MAX);
  assert.equal(again[0], '일 19');

  next.clear();
  assert.deepEqual(again, []);
  assert.equal(existsSync(join(home, 'hub-asks.json')), false);
});

test('망가진 파일은 빈 목록으로 본다', () => {
  const home = mkdtempSync(join(tmpdir(), 'moida-asks-'));
  writeFileSync(join(home, 'hub-asks.json'), '{');
  new RecentAsks(home, (v) => assert.deepEqual(v.items, []));
});
