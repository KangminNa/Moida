import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readerFor, Survey } from './index';

test('종류 · 칸 · 블록 · 정리본 줄을 세고 글 내용은 담지 않는다', () => {
  const survey = new Survey();
  const records = [
    { type: 'user', version: '2.1.300', uuid: 'a', message: { content: '비밀 내용' } },
    {
      type: 'assistant',
      version: '2.1.300',
      uuid: 'b',
      message: {
        content: [
          { type: 'text', text: '답' },
          { type: 'thinking', thinking: '' },
        ],
      },
    },
    { type: 'system', subtype: 'compact_boundary', uuid: 'c' },
    { type: 'new-kind' },
  ];
  const reader = readerFor('claude_code');
  survey.file('claude_code', 1234);
  for (const r of records) {
    survey.record('claude_code', r);
    reader.feed(r);
  }
  survey.lines('claude_code', reader.finish());
  survey.reads('claude_code', reader.counts);
  const t = survey.report().claude_code;
  assert.ok(t);
  assert.equal(t.files, 1);
  assert.equal(t.bytes, 1234);
  assert.deepEqual(t.versions, { '2.1.300': 2 });
  assert.deepEqual(t.types, { user: 1, assistant: 1, 'system/compact_boundary': 1, 'new-kind': 1 });
  assert.deepEqual(t.blocks, { 'assistant.text': 1, 'assistant.thinking': 1 });
  assert.deepEqual(t.lines, { user: 1, assistant: 1, 'signal.compact': 1 });
  assert.deepEqual(t.unknown, { 'new-kind': 1 });
  assert.doesNotMatch(JSON.stringify(survey.report()), /비밀 내용/);
});

test('Codex는 event_msg · response_item 안의 종류와 payload 칸을 센다', () => {
  const survey = new Survey();
  survey.record('codex', { type: 'session_meta', payload: { id: 'x', cli_version: '0.150.0' } });
  survey.record('codex', { type: 'event_msg', payload: { type: 'user_message', message: '말' } });
  const t = survey.report().codex;
  assert.deepEqual(t?.types, { session_meta: 1, 'event_msg.user_message': 1 });
  assert.deepEqual(t?.versions, { '0.150.0': 1 });
  assert.equal(t?.keys['payload.message'], 1);
});
