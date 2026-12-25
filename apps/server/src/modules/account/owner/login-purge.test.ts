import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { ApiClient, type TestUser } from '../../../testing/api-client';
import { Database, SystemActor } from '../../platform';
import { LoginPurgeService } from './login-purge.service';

// 끝난 로그인 지우기: 만료 · 무효가 된 지 30일. 새 곳 로그인을 가릴 90일 안의 로그인과 기기마다 가장 새 토큰은 남긴다

let api: ApiClient;
let owner: TestUser;
before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  await api.useSiteUrl(owner);
});
after(() => api.close());

test('오래전에 끝난 것만 지우고, 지금 로그인과 연결한 기기는 그대로 쓴다', async () => {
  const token = await api.connectDevice(owner, 'login-purge');
  const { sql } = api.service(Database);
  const now = new Date();
  const ago = (days: number) => new Date(now.getTime() - days * 86_400_000);
  const [device] = await sql`SELECT id, user_id FROM account.devices WHERE name = 'login-purge'`;
  const [me] = await sql`SELECT user_id FROM account.web_sessions LIMIT 1`;
  const mark = randomUUID();
  const session = (name: string, created: Date, expires: Date, revoked: Date | null) => sql`
    INSERT INTO account.web_sessions (user_id, token_hash, created_at, expires_at, revoked_at)
    VALUES (${me?.user_id}, ${`${mark}:${name}`}, ${created}, ${expires}, ${revoked})`;
  await session('old', ago(100), ago(70), null);
  await session('revoked', ago(100), ago(-10), ago(31));
  await session('known-place', ago(80), ago(50), null);
  await session('just-ended', ago(100), ago(5), null);
  const oauth = (name: string, created: Date, expires: Date, revoked: Date | null) => sql`
    INSERT INTO account.oauth_tokens (device_id, kind, token_hash, created_at, expires_at, revoked_at)
    VALUES (${device?.id}, 'refresh', ${`${mark}:${name}`}, ${created}, ${expires}, ${revoked})`;
  await oauth('old', ago(90), ago(31), null);
  // 무효가 됐어도 본래 만료까지는 남겨 다시 쓰는 것을 알아챈다
  await oauth('reused', ago(60), ago(-10), ago(59));
  const idle = randomUUID();
  await sql`INSERT INTO account.devices (id, space_id, user_id, name)
    SELECT ${idle}, space_id, user_id, ${`쉬는 기기 ${mark}`} FROM account.devices WHERE id = ${device?.id}`;
  await sql`
    INSERT INTO account.oauth_tokens (device_id, kind, token_hash, created_at, expires_at) VALUES
      (${idle}, 'access', ${`${mark}:idle-1`}, ${ago(200)}, ${ago(199)}),
      (${idle}, 'refresh', ${`${mark}:idle-2`}, ${ago(150)}, ${ago(120)})`;

  await api.service(LoginPurgeService).purge(new SystemActor(), now);

  const left = await sql`
    SELECT split_part(token_hash, ':', 2) AS name FROM account.web_sessions WHERE starts_with(token_hash, ${mark})
    UNION ALL
    SELECT split_part(token_hash, ':', 2) FROM account.oauth_tokens WHERE starts_with(token_hash, ${mark})`;
  assert.deepEqual(left.map((r) => String(r.name)).sort(), [
    'idle-2',
    'just-ended',
    'known-place',
    'reused',
  ]);
  assert.equal((await api.get('/api/devices', owner)).status, 200);
  assert.equal((await api.mcp(token, 'tools/list')).status, 200);
  await sql`DELETE FROM account.web_sessions WHERE starts_with(token_hash, ${mark})`;
  await sql`DELETE FROM account.devices WHERE id = ${idle}`;
});
