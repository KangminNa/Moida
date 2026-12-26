import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { ApiClient, type TestUser } from '../../../testing/api-client';
import { TestHub } from '../../../testing/hub-app';

// 컴퓨터에 로그인된 AI (Codex 로그인 2026-12-26, docs/팀.md): Moda에 정한 AI(Claude)가 없는 컴퓨터는 거기 로그인된
// Codex로 일하고, 둘 다 있으면 정한 AI로 한다. Codex의 로그인은 쓸 때 바뀌어 한 컴퓨터에서 한 번에 하나만 돈다

// biome-ignore lint/suspicious/noExplicitAny: 시험은 응답의 모양을 그대로 읽는다
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let member: TestUser;
let hub: { id: string; token: string; link: TestHub };

async function call(name: string, args: Json): Promise<Json> {
  const res = await api.mcp(hub.token, 'tools/call', { name, arguments: args });
  const { result } = res.json() as Json;
  assert.ok(result && !result.isError, res.text);
  return result.structuredContent;
}
const lease = async (tools: string[], own = tools): Promise<Json[]> =>
  (await call('next_jobs', { tools, own_logins: own, wait_seconds: 0, limit: 5 })).jobs;
const open = async () => {
  const body = { requestId: randomUUID(), message: '정리해 줘', target: hub.id };
  const res = await api.request('POST', '/api/chats', member, body);
  assert.equal(res.status, 201, res.text);
};
const finish = (job: Json) =>
  call('submit_result', {
    request_id: randomUUID(),
    task_id: job.task.id,
    status: 'done',
    result: { text: '했어요' },
  });

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  await api.useSiteUrl(owner);
  member = (await api.joinMember(owner, `코덱스 ${randomUUID().slice(0, 4)}`)).user;
  const name = `코덱스 PC ${randomUUID().slice(0, 4)}`;
  const token = await TestHub.device(api, member, name);
  const link = await TestHub.ready(api, token, { name });
  const list = ((await api.get('/api/hubs', member)).json() as Json).hubs as Json[];
  hub = { id: String(list.find((h) => h.name === name)?.id), token, link };
});
after(async () => {
  hub?.link.close();
  await api.close();
});

test('Codex만 로그인한 컴퓨터는 Codex로, 한 번에 하나씩 일한다', async () => {
  await open();
  await open();
  assert.deepEqual(await lease(['codex'], []), [], '로그인이 없으면 받지 않는다');
  const [job, ...more] = await lease(['codex']);
  assert.deepEqual(more, []);
  assert.equal(job?.agent.tool, 'codex');
  assert.deepEqual(await lease(['codex']), [], '도는 동안은 다음 일을 주지 않는다');
  await finish(job as Json);
  const [next] = await lease(['codex']);
  assert.equal(next?.agent.tool, 'codex');
  // 돌려준 일을 Claude가 있는 컴퓨터가 다시 빌리면 정한 AI로 돌아온다
  await call('release_job', { task_id: next?.task.id, reason: '다시' });
  const [again] = await lease(['claude', 'codex']);
  assert.deepEqual([again?.task.id, again?.agent.tool], [next?.task.id, 'claude']);
  await finish(again as Json);
});

test('둘 다 로그인했으면 Moda에 정한 AI로 여럿을 한다', async () => {
  await open();
  await open();
  const jobs = await lease(['claude', 'codex']);
  assert.deepEqual(
    jobs.map((j) => j.agent.tool),
    ['claude', 'claude'],
  );
  for (const job of jobs) await finish(job);
});
