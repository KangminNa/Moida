import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type TestUser } from '../../../testing/api-client';
import { TestHub } from '../../../testing/hub-app';

// 폴더마다의 준비 · 테스트 명령 (O4c, docs/허브.md 5u): 관리자만 정하고, 셸 권한과 막는 명령은 저장할 때 본다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;
const DIR = '/Users/me/code/check';

let api: ApiClient;
let owner: TestUser;
let hub: TestHub;
let path: string;
let grants: string;

const read = async (): Promise<Json> => {
  const res = await api.get(`${path}?dir=${encodeURIComponent(DIR)}`, owner);
  assert.equal(res.status, 200, res.text);
  return res.json();
};
const save = (body: Json, who: TestUser = owner) =>
  api.request('PUT', path, who, { dir: DIR, version: 0, ...body });

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  await api.useSiteUrl(owner);
  const token = await TestHub.device(api, owner, '명령 노트북');
  hub = await TestHub.ready(api, token, { name: '명령 노트북' });
  const hubs = (await api.get('/api/hubs', owner)).json().hubs as Json[];
  const id = hubs.find((h) => h.name === '명령 노트북')?.id;
  path = `/api/hubs/${id}/check-command`;
  grants = `/api/hubs/${id}/grants`;
});
after(() => {
  hub.close();
  return api.close();
});

describe('테스트 명령', () => {
  test('파일 쓰기와 셸 쓰기 권한이 모두 있어야 정한다', async () => {
    assert.deepEqual(await read(), { dir: DIR, prepare: '', test: '', version: 0, granted: false });
    const grant = (hand: string) =>
      api.request('POST', grants, owner, { hand, target: '/Users/me/code', mode: 'write' });
    assert.equal((await grant('files')).status, 201);
    const no = await save({ test: 'pnpm test' });
    assert.deepEqual([no.status, no.json().reason], [422, 'shell_not_granted']);
    assert.equal((await grant('shell')).status, 201);
    assert.equal((await read()).granted, true);
  });

  test('저장하고 고치고 비운다. 본 버전이 다르면 409', async () => {
    const made = await save({ prepare: ' pnpm install ', test: 'pnpm test -- "내 것"' });
    assert.equal(made.status, 200, made.text);
    const { prepare, test: line, version } = made.json();
    assert.deepEqual([prepare, line, version], ['pnpm install', 'pnpm test -- "내 것"', 1]);
    assert.equal((await save({ test: 'make test' })).status, 409);
    const next = await save({ test: 'C:\\tools\\go.exe test ./...', version: 1 });
    assert.deepEqual([next.status, next.json().version], [200, 2]);
    assert.equal((await save({ test: '', version: 2 })).status, 200);
    assert.equal((await read()).test, '');
  });

  test('셸 글자와 위험한 명령은 받지 않는다', async () => {
    const { version } = await read();
    for (const line of [
      'pnpm build && pnpm test',
      'pnpm test | tee log',
      'echo $(whoami)',
      'pnpm test\nrm x',
      'CI=1 pnpm test',
      '"pnpm test',
      'sudo make test',
      '/bin/rm -rf .',
      'bash -c "make test"',
      'git push',
      'npm publish',
    ]) {
      const res = await save({ test: line, version });
      assert.deepEqual([res.status, res.json().reason], [422, 'command_not_allowed'], line);
      const first = await save({ prepare: line, test: 'pnpm test', version });
      assert.equal(first.status, 422, `준비: ${line}`);
    }
    assert.equal(
      (await save({ prepare: 'pnpm install', version })).status,
      422,
      '준비만은 안 된다',
    );
    assert.equal((await save({ test: 'bash test.sh', version })).status, 200);
  });

  test('방문자와 기기는 읽지도 정하지도 못한다', async () => {
    const at = `${path}?dir=${encodeURIComponent(DIR)}`;
    assert.equal((await api.get(at)).status, 403);
    const writer = await api.writeDevice(owner, '명령 기기');
    const res = await fetch(`${api.baseUrl}${path}`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${writer}`, 'content-type': 'application/json' },
      body: JSON.stringify({ dir: DIR, test: 'pnpm test', version: 0 }),
    });
    assert.equal(res.status, 403);
    assert.equal((await save({ dir: '상대/경로' })).status, 422);
  });
});
