import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startTarget } from './start-target.ts';

const mine = [{ id: 'a' }, { id: 'b' }];

test('새 세션은 자기 컴퓨터에서만, 서버는 관리자만', () => {
  assert.equal(startTarget('b', mine, false), 'b');
  assert.equal(startTarget('server', mine, false), 'a');
  assert.equal(startTarget('남의 것', mine, false), 'a');
  assert.equal(startTarget('server', [], false), null);
  assert.equal(startTarget('server', mine, true), 'server');
  assert.equal(startTarget('남의 것', mine, true), 'server');
  assert.equal(startTarget('a', mine, true), 'a');
});
