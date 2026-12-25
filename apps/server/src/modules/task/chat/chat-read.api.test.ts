import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { ApiClient, type TestUser } from '../../../testing/api-client';
import { AgentActor, Database, NotFound } from '../../platform';
import { ChatReadInput } from './chat-read.input';
import { ChatReadQuery } from './chat-read.query';

// 도구를 좁힌 일(코드 일)이 읽는 대화: 맡긴 대화만. 저장소의 글에 속아도 다른 대화가 나가지 않게.
// 넓은 일의 읽기는 session/read/session-read.api.test.ts

let api: ApiClient;
let owner: TestUser;

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
});
after(() => api.close());

async function openChat(message: string): Promise<string> {
  const body = { requestId: randomUUID(), message };
  const res = await api.request('POST', '/api/chats', owner, body);
  assert.equal(res.status, 201, res.text);
  return String(res.json().id);
}

test('도구를 좁힌 일은 맡긴 대화만 읽고, 다른 대화는 없는 것과 같다', async () => {
  const mine = await openChat('이 저장소를 고쳐 줘');
  const other = await openChat('다른 이야기');
  const [task] = await api.service(Database).sql<{ id: string; space_id: string }[]>`
    SELECT id, space_id FROM task.tasks WHERE payload->'chat'->>'chatId' = ${mine}`;
  assert.ok(task);
  const actor = (tools: ReadonlySet<string> | null) =>
    new AgentActor(task.space_id, randomUUID(), task.id, new Set(), new Set(), tools);
  const read = async (who: AgentActor, chatId?: string) => {
    const input = ChatReadInput.fromTool({
      from_turn: 1,
      ...(chatId ? { chat_id: chatId } : {}),
    });
    return JSON.stringify(await api.service(ChatReadQuery).read(who, input));
  };
  const code = actor(new Set(['chat_read']));
  assert.match(await read(code), /이 저장소를 고쳐 줘/);
  assert.match(await read(code, mine), /이 저장소를 고쳐 줘/);
  await assert.rejects(read(code, other), NotFound);
  assert.match(await read(actor(null), other), /다른 이야기/);
});
