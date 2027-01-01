import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RegistrySync } from './registry-sync';

const at = (hours: number) => new Date(Date.UTC(2027, 0, 1, hours));

test('처음에는 전부, 그 뒤에는 바뀐 것만, 30일이 지나면 다시 전부 받는다', () => {
  const sync = RegistrySync.first(at(0));
  assert.equal(sync.nextAt.getTime(), at(0).getTime() + RegistrySync.FIRST_MS);
  sync.begin(at(1));
  assert.deepEqual([sync.since, sync.cursor], [null, null]);
  assert.equal(sync.turn('a:1'), false);
  sync.begin(at(2));
  assert.equal(sync.cursor, 'a:1', '받던 차례를 잇는다');
  assert.equal(sync.turn(null), true);
  assert.equal(sync.nextAt.getTime(), at(25).getTime());

  sync.begin(at(25));
  assert.equal(sync.since?.getTime(), at(0).getTime(), '앞 차례의 시작보다 한 시간 앞부터');
  assert.equal(sync.turn(null), false);
  sync.begin(at(1 + 24 * 30));
  assert.equal(sync.since, null);
});

test('실패하면 받던 쪽을 두고 한 시간 뒤에, 하루를 넘기면 처음부터', () => {
  const sync = RegistrySync.first(at(0));
  sync.begin(at(1));
  sync.turn('b:2');
  sync.fail('답하지 않아요', at(1));
  assert.deepEqual([sync.nextAt.getTime(), sync.cursor], [at(2).getTime(), 'b:2']);
  sync.begin(at(2));
  assert.equal(sync.cursor, 'b:2');
  sync.begin(at(25));
  assert.equal(sync.cursor, null);
});
