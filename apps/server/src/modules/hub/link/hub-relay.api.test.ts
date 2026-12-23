import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { ApiClient, type TestUser } from '../../../testing/api-client';
import { TestHub } from '../../../testing/hub-app';
import { OutboxWorker } from '../../platform';

// 앱의 연결은 서버 프로세스에만, 이벤트 처리는 에이전트(worker) 프로세스에만 있다 (2026-12-23).
// 서버를 둘 띄워 앱이 붙지 않은 쪽에서만 이벤트를 처리해도 앱이 할 일을 받는지 본다

let api: ApiClient;
let worker: ApiClient;
let owner: TestUser;
let hub: TestHub;

before(async () => {
  api = await ApiClient.start();
  worker = await ApiClient.start();
  owner = await api.signIn();
  await api.useSiteUrl(owner);
  hub = await TestHub.ready(api, await TestHub.device(api, owner, 'relay'), { name: 'relay PC' });
});
after(async () => {
  hub.close();
  await worker.close();
  await api.close();
});

test('다른 프로세스가 처리한 이벤트의 할 일도 붙어 있는 앱이 바로 받는다', async () => {
  const hubs = (await api.get('/api/hubs', owner)).json().hubs as { id: string; name: string }[];
  const hubId = hubs.find((h) => h.name === 'relay PC')?.id;
  const grant = { hand: 'files', target: '/Users/me/code', mode: 'write' };
  await api.request('POST', `/api/hubs/${hubId}/grants`, owner, grant);
  const opened = await api.request('POST', '/api/chats', owner, {
    requestId: randomUUID(),
    message: '고쳐 줘',
    target: hubId,
    workDir: '/Users/me/code/app',
    copy: {},
  });
  assert.equal(opened.status, 201, opened.text);
  const asks = hub.next('workspace.make');
  for (let i = 0; i < 200 && (await worker.service(OutboxWorker).tick()) > 0; i++);
  const { data } = await asks;
  assert.equal(data.workspaceId, (opened.json().copy as { id: string }).id);
});
