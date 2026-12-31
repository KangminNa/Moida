import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AppCommands } from '../app-commands';
import { AppMessage } from '../app-message';
import { type JobPress, pressJob } from './job-press';

// 화면에서 온 말은 모양을 본 뒤에만 쓴다 (docs/허브.md 8d장)

const ID = '0193e000-0000-7000-8000-000000000001';
const TASK = '0193e000-0000-7000-8000-000000000002';

function press(msg: object): JobPress | undefined {
  const got: JobPress[] = [];
  const commands = { job: (p: JobPress) => got.push(p) } as unknown as AppCommands;
  const read = AppMessage.read(JSON.stringify({ type: 'job', ...msg }));
  if (read) pressJob(read, commands);
  return got[0];
}

test('후보: 셋까지만 받고, 모양이 틀리면 하나에게 맡기는 것으로 바꾸지 않고 버린다', () => {
  const send = (rivals?: unknown) =>
    press({ do: 'send', text: '고쳐줘', kind: 'code', folder: '/a', copy: true, rivals });
  const two = [
    { engine: 'claude', model: '' },
    { engine: 'codex', model: '' },
  ];
  const place = (p?: JobPress) => (p?.do === 'send' ? p.place : null);
  assert.deepEqual(place(send(two)), { kind: 'code', folder: '/a', copy: true, rivals: two });
  assert.deepEqual(place(send())?.rivals, []);
  assert.equal(send([...two, ...two]), undefined);
  assert.equal(send([{ engine: 'claude' }, null]), undefined);
  assert.equal(send('claude'), undefined);
});

test('고르기: 후보 하나이거나 모두 쓰지 않기를 밝힌 것만', () => {
  const pick = (more: object) => press({ do: 'pick', chatId: ID, turn: 1, version: 2, ...more });
  const base = { do: 'pick', chatId: ID, turn: 1, version: 2 };
  assert.deepEqual(pick({ taskId: TASK }), { ...base, taskId: TASK });
  assert.deepEqual(pick({ none: true }), { ...base, taskId: null });
  assert.equal(pick({}), undefined);
  assert.equal(pick({ taskId: '이상한 값' }), undefined);
  assert.equal(pick({ taskId: TASK, none: true }), undefined);
  assert.equal(pick({ taskId: TASK, version: '2' }), undefined);
});

test('커밋 · PR: 고른 파일과 제목이 있어야 하고, 어디까지인지는 셋 가운데 하나', () => {
  const ship = (more: object) =>
    press({
      do: 'ship',
      chatId: ID,
      act: 'pr',
      files: ['a.ts'],
      title: ' 고치기 ',
      body: '',
      ...more,
    });
  const wish = { act: 'pr', files: ['a.ts'], except: [], title: '고치기', body: '', follow: null };
  assert.deepEqual(ship({}), { do: 'ship', chatId: ID, wish });
  assert.deepEqual(ship({ follow: true, act: 'commit' }), {
    do: 'ship',
    chatId: ID,
    wish: { ...wish, act: 'commit', follow: true },
  });
  assert.deepEqual(ship({ files: [] }), { do: 'ship', chatId: ID, wish: { ...wish, files: [] } });
  for (const bad of [
    { act: 'merge' },
    { act: undefined },
    { title: '  ' },
    { title: '가'.repeat(201) },
    { body: '가'.repeat(20_001) },
    { files: 'a.ts' },
    { files: [''] },
    { files: [1] },
    { files: Array(501).fill('a.ts') },
    { chatId: undefined },
  ])
    assert.equal(ship(bad), undefined, JSON.stringify(bad).slice(0, 40));
  assert.deepEqual(press({ do: 'shipLook', chatId: ID }), { do: 'shipLook', chatId: ID });
  assert.equal(press({ do: 'shipFollow', chatId: ID }), undefined);
  assert.deepEqual(press({ do: 'shipFollow', chatId: ID, on: false }), {
    do: 'shipFollow',
    chatId: ID,
    on: false,
  });
});

test('사진 · 모델: 사진만으로도 보내고, 모양이 틀리면 버린다', () => {
  const send = (more: object) => press({ do: 'send', kind: 'desktop', ...more });
  const more = (p?: JobPress) => (p?.do === 'send' ? p.more : null);
  assert.deepEqual(more(send({ photos: [ID] })), { photos: [ID], tune: null });
  assert.deepEqual(more(send({ text: '봐줘', model: '', effort: 'high' })), {
    photos: [],
    tune: { model: '', effort: 'high' },
  });
  assert.equal(send({}), undefined);
  assert.equal(send({ text: '봐줘', photos: ['../x'] }), undefined);
  assert.equal(send({ text: '봐줘', photos: [ID, ID, ID, ID, ID] }), undefined);
  assert.equal(send({ text: '봐줘', model: 'a'.repeat(81), effort: '' }), undefined);
  assert.deepEqual(press({ do: 'options' }), { do: 'options', chatId: null });
});
