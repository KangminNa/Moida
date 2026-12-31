import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readPage, trailOf } from './page-answer';

test('명령을 읽고, 읽을 수 없는 것이 하나라도 있으면 답 전체를 버린다', () => {
  const out = readPage(
    '```json\n{"say":"쓰기","do":[{"fill":[{"n":1,"text":"가"},{"n":2,"text":3}]},{"press":"확인"},{"press":4},{"key":"Enter","for":"search"},{"wait":99999},{"dialog":false}],"see":true}\n```',
  );
  assert.deepEqual(out?.acts, [
    { kind: 'fill', n: 1, text: '가' },
    { kind: 'fill', n: 2, text: '3' },
    { kind: 'press', at: '확인' },
    { kind: 'press', at: 4 },
    { kind: 'key', key: 'Enter', why: 'search' },
    { kind: 'wait', ms: 3000 },
    { kind: 'dialog', ok: false },
  ]);
  assert.equal(out?.see, true);
  assert.equal(out?.done, false);
  assert.equal(out?.name, null);
  const name = (text: unknown) => readPage(JSON.stringify({ do: [], name: text }))?.name;
  assert.equal(name('휴가 신청'), '휴가 신청');
  for (const bad of ['', '가', '"따옴표"', '가'.repeat(31), 3]) assert.equal(name(bad), null);
  for (const bad of ['', '{"do":3}', '{"do":[{"press":1},{"eval":"x"}]}', '{"do":[{"key":"F5"}]}'])
    assert.equal(readPage(bad), null, bad);
});

test('사용법의 자취에는 누른 것의 이름만 남기고 찾기 · 기다리기는 뺀다', () => {
  assert.deepEqual(trailOf({ kind: 'press', at: 4 }, '저장'), {
    kind: 'press',
    on: '저장',
    row: '',
    check: false,
  });
  assert.equal(trailOf({ kind: 'find', text: 'x' }, ''), null);
});
