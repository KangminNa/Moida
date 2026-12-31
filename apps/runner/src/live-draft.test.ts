import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { LiveDraft, type LiveSnapshot } from './live-draft';
import { RunEvent } from './progress';
import { Redactor } from './redactor';

const line = (event: object, parent: string | null = null) =>
  JSON.stringify({ type: 'stream_event', event, parent_tool_use_id: parent });
const start = (type: string, extra: object = {}) =>
  line({ type: 'content_block_start', index: 0, content_block: { type, ...extra } });
const text = (value: string) =>
  line({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: value } });
const think = (value: string) =>
  line({
    type: 'content_block_delta',
    index: 0,
    delta: { type: 'thinking_delta', thinking: value },
  });
const message = line({ type: 'message_start', message: {} });

/** 보낸 모습을 적는다. chat이 false면 대화의 일이 아니라고 답한다 */
function recorder(chat = true) {
  const sent: LiveSnapshot[] = [];
  const send = async (snapshot: LiveSnapshot) => {
    sent.push(snapshot);
    return chat;
  };
  return { sent, send };
}

const settle = () => new Promise((done) => setTimeout(done, 20));

describe('LiveDraft', () => {
  test('조각을 모아 쓰는 중인 답 · 생각 · 하는 일을 만든다', () => {
    const draft = new LiveDraft(recorder().send, new Redactor([]));
    draft.read(message, []);
    draft.read(start('thinking'), []);
    draft.read(think('무엇을 '), []);
    draft.read(think('물었나'), []);
    assert.equal(draft.snapshot().doing, '생각하는 중');
    draft.read(start('text'), []);
    draft.read(text('안녕'), []);
    draft.read(text('하세요'), []);
    assert.deepEqual(draft.snapshot(), {
      text: '안녕하세요',
      thinking: '무엇을 물었나',
      doing: '답을 쓰는 중',
    });
  });

  test('새 메시지가 글을 쓰기 시작하면 앞 글을 비운다. 하위 에이전트의 줄은 넘어간다', () => {
    const draft = new LiveDraft(recorder().send, new Redactor([]));
    draft.read(message, []);
    draft.read(start('text'), []);
    draft.read(text('먼저 볼게요'), []);
    draft.read(start('tool_use', { name: 'mcp__moida__drive_put' }), []);
    assert.equal(draft.snapshot().doing, 'drive_put');
    draft.read(null, [new RunEvent(RunEvent.READ, 'Read src/a.ts', 0)]);
    assert.equal(draft.snapshot().doing, '파일 읽는 중 · src/a.ts');
    draft.read(null, [new RunEvent(RunEvent.WRITE, 'mcp__x-pc__pc_status', 0)]);
    assert.equal(draft.snapshot().doing, '컴퓨터 작업 기다리는 중');
    draft.read(null, [new RunEvent(RunEvent.WRITE, 'mcp__x-notion__search', 0)]);
    assert.equal(draft.snapshot().doing, '하는 중 · notion search');
    assert.equal(draft.snapshot().text, '먼저 볼게요');
    draft.read(
      line({ type: 'content_block_delta', delta: { type: 'text_delta', text: '!' } }, 'toolu_1'),
      [],
    );
    assert.equal(draft.snapshot().text, '먼저 볼게요');
    draft.read(message, []);
    draft.read(start('text'), []);
    draft.read(text('다 봤어요'), []);
    assert.equal(draft.snapshot().text, '다 봤어요');
  });

  test('도구의 결과를 다 받으면 생각하는 중이다 (끝난 화면 일이 하는 중으로 남지 않게)', () => {
    const draft = new LiveDraft(recorder().send, new Redactor([]));
    const got = (id: string, parent: string | null = null) =>
      JSON.stringify({
        type: 'user',
        message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id }] },
        parent_tool_use_id: parent,
      });
    draft.read(start('tool_use', { id: 'a', name: 'mcp__x-pc__pc_do' }), []);
    draft.read(start('tool_use', { id: 'b', name: 'mcp__x-pc__pc_do' }), []);
    draft.read(null, [new RunEvent(RunEvent.WRITE, 'mcp__x-pc__pc_do', 0)]);
    draft.read(got('a'), []);
    draft.read(got('sub', 'b'), []);
    assert.equal(draft.snapshot().doing, '화면 보며 일하는 중');
    draft.read(got('b'), []);
    assert.equal(draft.snapshot().doing, '생각하는 중');
  });

  test('토큰을 지우고 길면 뒤쪽을 남긴다', () => {
    const draft = new LiveDraft(recorder().send, new Redactor(['secret-token']));
    draft.read(start('text'), []);
    draft.read(text(`${'가'.repeat(LiveDraft.TEXT_MAX)}secret-token 끝`), []);
    const shown = draft.snapshot().text;
    assert.equal(shown.length, LiveDraft.TEXT_MAX);
    assert.ok(shown.endsWith('[지움: 토큰] 끝'));
    assert.ok(!shown.includes('secret-token'));
  });

  test('바뀐 것만 보내고, 끝나면 빈 모습으로 거둔다', async () => {
    const { sent, send } = recorder();
    const draft = new LiveDraft(send, new Redactor([]));
    draft.read(start('text'), []);
    draft.read(text('하나'), []);
    await settle();
    assert.equal(sent.length, 1);
    assert.equal(sent[0]?.text, '하나');
    draft.read(null, [new RunEvent(RunEvent.ERROR, '실패', 0)]);
    await settle();
    assert.equal(sent.length, 1, '오류 기록은 하는 일이 아니다');
    await draft.stop();
    assert.deepEqual(sent.at(-1), { text: '', thinking: '', doing: '' });
  });

  test('대화의 일이 아니라고 답하면 그만 보낸다', async () => {
    const { sent, send } = recorder(false);
    const draft = new LiveDraft(send, new Redactor([]));
    draft.read(start('text'), []);
    draft.read(text('하나'), []);
    await settle();
    draft.read(text('둘'), []);
    await settle();
    await draft.stop();
    assert.equal(sent.length, 1);
  });
});
