import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HubRuns } from './hub-runs';

test('끝 결과: 화면 사진 하나는 그대로 가고, 넘치면 잘렸다고만 (V1)', () => {
  const photo = { outputs: [{ done: true, image: 'A'.repeat(320 * 1024) }] };
  assert.equal(HubRuns.capped(photo), photo);
  const big = { outputs: [{ image: 'A'.repeat(400 * 1024) }] };
  assert.equal((HubRuns.capped(big) as { truncated?: boolean }).truncated, true);
});

test('로컬 스크립트의 그림은 서버에 보내지 않는다', () => {
  const kept = HubRuns.withoutImages({ outputs: [{ done: true, image: 'AAAA', width: 3 }] });
  assert.deepEqual(kept, { outputs: [{ done: true, image: '[그림]', width: 3 }] });
});
