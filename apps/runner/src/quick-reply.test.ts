import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Json } from './json';
import { QuickReplies } from './quick-reply';

const script = (out: object, more: object = {}) =>
  Json.of({ status: 'done', summary: '마쳤어요', result: { outputs: [out], ...more } });

test('연 것은 사람이 부른 이름으로, 받침에 맞춰 답한다', () => {
  const done = script({ app: 'x' });
  assert.equal(QuickReplies.of('app_open', { app: 'Notion' }, done, '노션'), '노션을 열었어요');
  assert.equal(QuickReplies.of('app_open', { app: 'Figma' }, done, '피그마'), '피그마를 열었어요');
  assert.equal(
    QuickReplies.of('web_open', { url: 'https://github.com' }, done),
    'github.com 열었어요',
  );
});

test('폴더는 수와 이름 스무 개까지, 비었으면 비었다고', () => {
  const entries = Array.from({ length: 23 }, (_, i) => ({
    path: `f${i}`,
    type: i ? 'file' : 'dir',
  }));
  const text = QuickReplies.of('folder_list', {}, script({ path: '/me/Downloads', entries })) ?? '';
  assert.match(text, /^Downloads: 23개 있어요\n\n- f0\/\n- f1\n/);
  assert.match(text, /- f19\n- 그 밖에 3개$/);
  const empty = script({ path: 'C:\\Users\\me\\Desktop', entries: [] });
  assert.equal(QuickReplies.of('folder_list', {}, empty), 'Desktop: 비어 있어요');
});

test('결과를 읽어야 하는 명령 · 모양이 다른 결과 · 모르는 명령은 null', () => {
  assert.equal(QuickReplies.of('file_read', {}, script({ text: '글' })), null);
  assert.equal(QuickReplies.of('folder_list', {}, script({})), null);
  assert.equal(QuickReplies.of('app_open', {}, Json.of({ status: 'done' })), null);
  assert.equal(QuickReplies.of('constructor', {}, script({})), null);
});

test('미리 보기로 넘긴 것은 했다고 하지 않는다', () => {
  const skipped = script({}, { previewed: [{ hand: 'desktop', verb: 'open' }] });
  assert.equal(QuickReplies.of('app_open', { app: 'x' }, skipped), QuickReplies.PREVIEWED);
});
