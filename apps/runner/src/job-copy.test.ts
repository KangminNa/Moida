import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { JobCopy } from './job-copy';
import { JobEntered } from './job-entered';
import { Json } from './json';
import { PromptPack } from './prompt-pack';
import { SubtaskResult } from './subtask-result';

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

test('나눈 일의 사본: 직접 합치지 말라고 알리고, 세션의 사본에는 나누는 법을 알린다', () => {
  const copy = { source: '/Users/me/code/app', branch: 'moida/1223-ab12' };
  const part = JobCopy.from(Json.of({ copy, part: { id: 'w1' } }))?.part(PACK) ?? '';
  assert.match(part, /직접 합치지 않습니다/);
  assert.doesNotMatch(part, /split/);
  assert.match(JobCopy.from(Json.of({ chat: { copy } }))?.part(PACK) ?? '', /split/);
});

test('나눈 일의 결과: 합친 것은 알리고, 충돌은 파일과 푸는 명령을 준다', () => {
  const line = (merge: object | null) =>
    SubtaskResult.from(Json.of({ title: '화면', agent: 'Moda', status: 'done', merge })).line(PACK);
  const branch = 'moida/1223-ab12';
  assert.match(line({ state: 'merged', branch, files: [] }), /moida\/1223-ab12를 지금 폴더에 합쳤/);
  const conflict = line({ state: 'conflict', branch, files: ['src/a.ts'] });
  assert.match(conflict, /git merge moida\/1223-ab12/);
  assert.match(conflict, /- src\/a\.ts/);
  assert.match(line({ state: 'failed', branch, files: [], error: '비밀 파일' }), /까닭: 비밀 파일/);
  assert.doesNotMatch(line(null), /합치기/);
});

test('화면에서 폴더로 옮긴 회차: 알아낸 것을 싣고 다시 눌러 확인하라고 알린다', () => {
  const found = '엑셀 버튼을 누르면 오류가 난다';
  const part = JobEntered.from(Json.of({ chat: { chatId: 'c', entered: { found } } }))?.part(PACK);
  assert.match(part ?? '', /엑셀 버튼을 누르면 오류가 난다/);
  assert.match(part ?? '', /다시 눌러 확인/);
  assert.equal(JobEntered.from(Json.of({ chat: { chatId: 'c' } })), null);
});
