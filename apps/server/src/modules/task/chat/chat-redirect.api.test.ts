import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, type TestUser } from '../../../testing/api-client';
import { TestHub } from '../../../testing/hub-app';
import { Database, OutboxWorker } from '../../platform';

// 지시 바꾸기와 멈춤 단축키 (H4h 2026-12-19, docs/허브.md 5g):
// 도는 회차에 redirect를 보내면 그 회차를 멈추고 새 회차를 연다 (덧붙이지 않는다, 새 회차는 바꾼 회차를 안다).
// 허브가 halt를 보내면 그 컴퓨터를 향한 대화의 도는 일이 멈춘다 (이벤트 hub.computer.halted)

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

const open = async (message: string, extra: object = {}): Promise<Json> =>
  ok(
    await api.request('POST', '/api/chats', owner, { requestId: randomUUID(), message, ...extra }),
    201,
  );
const turns = async (id: string): Promise<Json[]> =>
  ok(await api.get(`/api/chats/${id}`, owner)).turns as Json[];
const statusOf = async (taskId: string): Promise<string> =>
  ok(await api.get(`/api/tasks/${taskId}`, owner)).status;
const redirect = (chat: Json, requestId: string, message: string) =>
  api.request('POST', `/api/chats/${chat.id}/redirect`, owner, {
    requestId,
    version: chat.version,
    message,
  });

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  await api.useSiteUrl(owner);
});
after(() => api.close());

describe('지시 바꾸기', () => {
  test('도는 회차를 멈추고 새 회차를 연다. 새 회차는 앞 지시를 알고, 같은 requestId는 한 번만', async () => {
    const chat = await open('엑셀 표를 정리해 줘');
    const [first] = await turns(chat.id);
    const requestId = randomUUID();
    const moved = ok(await redirect(chat, requestId, '아니, 표 말고 차트로 만들어 줘'), 201);
    assert.equal(await statusOf(first?.taskId), 'cancelled', '앞 회차는 멈춘다');
    const after = await turns(chat.id);
    assert.equal(after.length, 2);
    const second = after[1] as Json;
    assert.equal(second.message, '아니, 표 말고 차트로 만들어 줘');
    const [row] = await api.service(Database).sql<{ payload: Json }[]>`
      SELECT payload FROM task.tasks WHERE id = ${second.taskId}`;
    assert.deepEqual(row?.payload.chat.redirect, { turn: 1, before: '엑셀 표를 정리해 줘' });
    ok(await redirect({ ...chat, version: moved.version }, requestId, '다시'), 201);
    assert.equal((await turns(chat.id)).length, 2, '같은 requestId는 한 번만');
  });

  test('끝난 대화면 보통 메시지처럼 새 회차 (바꾼 회차 표시 없음)', async () => {
    const chat = await open('끝날 대화');
    const [first] = await turns(chat.id);
    const stopped = ok(
      await api.request('POST', `/api/chats/${chat.id}/stop`, owner, { version: chat.version }),
    );
    assert.equal(await statusOf(first?.taskId), 'cancelled');
    ok(await redirect({ ...chat, version: stopped.version }, randomUUID(), '새 지시'), 201);
    const second = (await turns(chat.id))[1] as Json;
    const [row] = await api.service(Database).sql<{ payload: Json }[]>`
      SELECT payload FROM task.tasks WHERE id = ${second.taskId}`;
    assert.equal(row?.payload.chat.redirect, undefined);
  });

  test('잇달아 5번 바꾸면 그다음은 422', async () => {
    let chat = await open('맴도는 대화');
    for (let i = 0; i < 5; i++)
      chat = ok(await redirect(chat, randomUUID(), `바꾸기 ${i + 1}`), 201);
    assert.equal((await redirect(chat, randomUUID(), '여섯 번째')).status, 422);
  });
});

describe('허브의 멈춤 단축키', () => {
  test('halt를 보내면 그 컴퓨터를 향한 대화의 도는 일이 멈추고, 다른 대화는 그대로', async () => {
    const name = `halt 노트북 ${randomUUID().slice(0, 8)}`;
    const token = await TestHub.device(api, owner, name);
    const hub = await TestHub.ready(api, token, { name });
    const { hubs } = ok(await api.get('/api/hubs', owner));
    const hubId = (hubs as Json[]).find((h) => h.name === name)?.id;
    const aimed = await open('그 컴퓨터에서 할 일', { target: hubId });
    const other = await open('서버에서 할 일');
    hub.send('halt', { reason: 'nope' });
    assert.equal((await hub.next('error')).data.code, 'invalid_request');
    hub.send('halt', { reason: 'hotkey' });
    const refused = await hub.next('error', 500).catch(() => null);
    assert.equal(refused, null, JSON.stringify(refused));
    const worker = api.service(OutboxWorker);
    const [aimedTurn] = await turns(aimed.id);
    for (
      let tries = 0;
      tries < 50 && (await statusOf(aimedTurn?.taskId)) !== 'cancelled';
      tries++
    ) {
      await worker.tick();
      await new Promise((wake) => setTimeout(wake, 50));
    }
    assert.equal(await statusOf(aimedTurn?.taskId), 'cancelled');
    const [otherTurn] = await turns(other.id);
    assert.notEqual(await statusOf(otherTurn?.taskId), 'cancelled');
    hub.close();
  });
});
