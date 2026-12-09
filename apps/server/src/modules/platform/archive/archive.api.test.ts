import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ApiClient, TestUser } from '../../../testing/api-client';
import { ZipReader } from '../base/zip-reader';

// 백업 zip 내려받기 (docs/보관형식.md). 모듈마다의 내용은 그 모듈의 시험과 archive-restore.api.test가 본다.
// 여기서는 입구만: 누가 받는지, 받은 것이 zip이고 앞부분이 있는지, 지운 vault의 파일이 없는지 (2026-12-09).

let api: ApiClient;
let owner: TestUser;

function download(as?: TestUser): Promise<Response> {
  return fetch(`${api.baseUrl}/api/archive.zip`, { headers: as ? { cookie: as.header } : {} });
}

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
});
after(() => api.close());

describe('백업 zip', () => {
  test('방문자는 받지 못한다', async () => {
    assert.equal((await download()).status, 403);
    assert.equal((await api.get('/api/archive.zip', TestUser.visitor)).status, 403);
  });

  test('주인은 zip을 받는다: 앞부분이 있고 vault 파일은 없다', async () => {
    const res = await download(owner);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'application/zip');
    assert.match(res.headers.get('content-disposition') ?? '', /moida-archive\.zip/);
    const names = [...ZipReader.read(Buffer.from(await res.arrayBuffer())).keys()];
    assert.ok(names.includes('moida.json'), names.join(', '));
    assert.equal(
      names.some((n) => n.startsWith('vault/')),
      false,
    );
  });
});
