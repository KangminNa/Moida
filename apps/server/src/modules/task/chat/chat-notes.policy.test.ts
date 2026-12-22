import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ChatNotes, type CodeNote } from './chat-notes.policy';

const note = (over: Partial<CodeNote> = {}): CodeNote => ({
  path: 'src/a.ts',
  line: 3,
  to: null,
  quote: 'const a = 1;',
  body: '이름을 바꿔 줘',
  ...over,
});

test('줄 메모: 말 하나로 묶고 자리와 그 줄의 코드를 붙인다', () => {
  assert.equal(
    ChatNotes.join('고쳐 줘', [note(), note({ line: 5, to: 7, quote: '' })]),
    '고쳐 줘\n\nsrc/a.ts:3\n```\nconst a = 1;\n```\n이름을 바꿔 줘\n\nsrc/a.ts:5-7\n이름을 바꿔 줘',
  );
  assert.ok(ChatNotes.join(null, [note()]).startsWith('src/a.ts:3\n'));
});

test('코드 안의 울타리보다 긴 울타리로 감싼다', () => {
  assert.match(ChatNotes.join(null, [note({ quote: '````md' })]), /\n`{5}\n````md\n`{5}\n/);
});
