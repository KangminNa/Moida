import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readPage, trailOf } from './page-answer';

test('명령을 읽고, 읽을 수 없는 것이 하나라도 있으면 답 전체를 버린다', () => {
  const out = readPage(
    '```json\n{"say":"쓰기","do":[{"fill":[{"n":1,"text":"가"},{"n":"날짜","text":3}]},{"choose":{"on":"구분","text":"연차"}},{"press":"확인"},{"press":4},{"key":"Enter","for":"search"},{"wait":99999},{"dialog":false}],"see":true}\n```',
  );
  assert.deepEqual(out?.acts, [
    { kind: 'fill', at: 1, text: '가' },
    { kind: 'fill', at: '날짜', text: '3' },
    { kind: 'choose', at: '구분', text: '연차' },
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
  assert.deepEqual(trailOf({ kind: 'choose', at: 4, text: '연차' }, '구분 → 연차'), {
    ...{ kind: 'press', on: '연차', row: '', check: false, from: '구분' },
  });
  assert.equal(trailOf({ kind: 'find', text: 'x' }, ''), null);
});

test('두 번 누르기 · 오른쪽 클릭 · 끌기 · 파일 · 치기 · 굴리기를 읽고, 자취에는 경로와 친 글을 이름으로 쓰지 않는다', () => {
  const read = (one: object) => readPage(JSON.stringify({ do: [one] }))?.acts[0] ?? null;
  assert.deepEqual(read({ double: 3 }), { kind: 'double', at: 3 });
  assert.deepEqual(read({ right: '메일' }), { kind: 'right', at: '메일' });
  assert.deepEqual(read({ drag: 1, to: '완료' }), { kind: 'drag', at: 1, to: '완료' });
  assert.deepEqual(read({ file: 2, path: '/a/b.png' }), {
    ...{ kind: 'file', at: 2, paths: ['/a/b.png'] },
  });
  assert.deepEqual(read({ type: '1\t2' }), { kind: 'type', text: '1\t2' });
  assert.deepEqual(read({ scroll: 'page', find: '글 50' }), {
    ...{ kind: 'scroll', at: null, find: '글 50', up: false },
  });
  for (const bad of [
    { drag: 1 },
    { file: 2 },
    { file: 2, path: [] },
    { file: 2, path: Array.from({ length: 11 }, (_, i) => `/${i}`) },
    { type: '' },
    { type: '가'.repeat(1501) },
  ])
    assert.equal(read(bad), null, JSON.stringify(bad));
  const file = trailOf({ kind: 'file', at: 2, paths: ['/Users/me/비밀.png'] }, '사진 올리기');
  assert.deepEqual(file, { kind: 'file', on: '사진 올리기' });
  assert.deepEqual(trailOf({ kind: 'drag', at: 1, to: 2 }, '카드 A → 완료'), {
    ...{ kind: 'drag', on: '카드 A', to: '완료' },
  });
});
