import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { JobCopy } from './job-copy';
import { Json } from './json';
import { PromptPack } from './prompt-pack';

// 사본에서 하는 일 (O2): 서버가 payload.chat.copy(회차)나 payload.copy(나눈 일)로 싣는다
const PACK = PromptPack.read(resolve(__dirname, '../../../skills'));

test('회차 · 나눈 일의 사본을 읽어 브랜치와 원본을 알린다, 없으면 단락이 없다', () => {
  const copy = { source: '/Users/me/code/app', branch: 'moida/1222-ab12' };
  for (const payload of [{ chat: { chatId: 'c', copy } }, { chat: { chatId: 'c' }, copy }]) {
    const part = JobCopy.from(Json.of(payload))?.part(PACK) ?? '';
    assert.match(part, /moida\/1222-ab12/);
    assert.match(part, /\/Users\/me\/code\/app/);
  }
  assert.equal(JobCopy.from(Json.of({ chat: { chatId: 'c' } })), null);
  assert.equal(JobCopy.from(Json.of({ copy: { source: '/a' } })), null);
});
