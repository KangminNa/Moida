import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { ApiClient, TestUser } from '../../../testing/api-client';
import { SystemActor } from '../base/actor';
import { BackupDoneInput } from './backup.input';
import { BackupService } from './backup.service';
import { BackupLastView } from './backup.view';

// 전체 백업의 기록 (docs/설치.md 7장): 명령줄만 적고 관리자만 본다. 7일이 지나면 stale

let api: ApiClient;
let owner: TestUser;

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
});
after(() => api.close());

test('명령줄이 적은 마지막 백업을 관리자만 본다', async () => {
  assert.equal((await api.get('/api/backups/last', TestUser.visitor)).status, 403);
  const service = api.service(BackupService);
  const input = BackupDoneInput.from({ bytes: '3000000000' });
  await service.done(new SystemActor(), input);
  const res = await api.get('/api/backups/last', owner);
  assert.equal(res.status, 200, res.text);
  const seen = res.json() as unknown as ReturnType<BackupLastView['toJSON']>;
  assert.equal(seen.last?.bytes, 3_000_000_000);
  assert.equal(seen.stale, false);
  for (const bytes of ['0', '-1', '1.5', 'x']) assert.throws(() => BackupDoneInput.from({ bytes }));
});

test('한 번도 없거나 7일이 지나면 stale', () => {
  const now = new Date('2026-12-25T00:00:00Z');
  const at = (day: number) => ({
    id: 'x',
    bytes: 1,
    finished_at: new Date(Date.UTC(2026, 11, day)),
  });
  assert.deepEqual(new BackupLastView(null, now).toJSON(), { last: null, stale: true });
  assert.equal(new BackupLastView(at(19) as never, now).toJSON().stale, false);
  assert.equal(new BackupLastView(at(17) as never, now).toJSON().stale, true);
});
