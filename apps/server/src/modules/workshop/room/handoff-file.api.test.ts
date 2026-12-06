import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ApiClient, TestUser } from '../../../testing/api-client';

// 넘겨받은 파일 받기 길 (K3b-1, docs/작업장.md 18.6): GET api/room-versions/download는 표(x-moida-download-room)로만 연다.
// 로그인 · 기기 토큰은 표가 아니라서 방문자 · write 기기 · 주인 모두 표 없이는 403.
// 표를 받아 실제로 내려받는 흐름은 작업 토큰 · task 일이 함께 필요해 src/testing/workshop-handoff-files.api.test.ts에 있다

let api: ApiClient;
let owner: TestUser;
let device: string;

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  device = await api.writeDevice(owner, 'handoff-file-write');
});
after(() => api.close());

describe('GET api/room-versions/download (보는 사람별)', () => {
  test('방문자 · write 기기 · 주인 모두 표 없이는 403', async () => {
    assert.equal((await api.get('/api/room-versions/download', TestUser.visitor)).status, 403);
    assert.equal((await api.get('/api/room-versions/download', owner)).status, 403);
    const res = await fetch(`${api.baseUrl}/api/room-versions/download`, {
      headers: { authorization: `Bearer ${device}` },
    });
    assert.equal(res.status, 403);
  });

  test('주인이라도 틀린 표는 403', async () => {
    const res = await api.request('GET', '/api/room-versions/download', owner, undefined, {
      'x-moida-download-room': 'not-a-ticket',
    });
    assert.equal(res.status, 403);
  });
});
