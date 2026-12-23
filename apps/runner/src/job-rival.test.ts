import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { JobCopy } from './job-copy';
import { JobRival } from './job-rival';
import { Json } from './json';
import { PromptPack } from './prompt-pack';

const PACK = PromptPack.read(resolve(__dirname, '../../../skills'));

test('후보의 일은 앞 대화와 끝내는 법을 받고, 나누거나 합치는 이야기는 받지 않는다', () => {
  const payload = Json.of({
    rival: { count: 2, history: [{ from: 'owner', text: '검색이 느려요' }] },
    copy: { source: '/a', branch: 'moida/1' },
    part: { id: 'w1' },
  });
  const part = JobRival.from(payload)?.part(PACK) ?? '';
  assert.match(part, /2개/);
  assert.match(part, /검색이 느려요/);
  assert.match(part, /테스트: /);
  assert.doesNotMatch(part, /\{\{/);
  const copy = JobCopy.from(payload)?.part(PACK) ?? '';
  assert.match(copy, /moida\/1/);
  assert.doesNotMatch(copy, /split/);
  assert.equal(JobRival.from(Json.of({ part: { id: 'w1' } })), null);
});
