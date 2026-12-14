import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { after, before, describe, mock, test } from 'node:test';
import { Logger } from '@nestjs/common';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { AgentLogins, Database, Jws, type PublicJwk } from '../../platform';
import { OidcService } from './oidc.service';
import { OidcClient } from './oidc-client.policy';

// OIDC 제공자 (작업장 W2c, docs/작업장.md 13.7): Penpot이 하는 순서 그대로 돌린다.
//   안내 문서 → 승인 요청(로그인한 브라우저) → 코드와 함께 콜백으로 → 코드를 토큰으로(비밀) → 서명 확인 → userinfo
// 그리고 코드 다시 쓰기 · 돌아올 주소 틀림 · 만료 · 비밀 틀림 · 로그인 없음 · Moda의 로그인 표 (W3f-0)

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

const PENPOT = 'http://127.0.0.1:9001';
const CALLBACK = `${PENPOT}/api/auth/oidc/callback`;
let api: ApiClient;
let owner: TestUser;
let secret: string;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

function authorizePath(extra: Record<string, string> = {}): string {
  const q = new URLSearchParams({
    response_type: 'code',
    client_id: 'penpot',
    redirect_uri: CALLBACK,
    scope: 'openid email profile',
    state: 'st-1',
    nonce: 'n-1',
    ...extra,
  });
  return `/oidc/authorize?${q}`;
}

/** 승인 요청 → 콜백 주소의 쿼리 */
async function authorize(
  as: TestUser,
  extra: Record<string, string> = {},
): Promise<URLSearchParams> {
  const res = await api.get(authorizePath(extra), as);
  assert.equal(res.status, 302, res.text);
  const to = new URL(res.location ?? '', api.baseUrl);
  assert.equal(`${to.origin}${to.pathname}`, CALLBACK);
  return to.searchParams;
}

function exchange(code: string, extra: Record<string, string> = {}): Promise<ApiResult> {
  return api.form('/oidc/token', {
    grant_type: 'authorization_code',
    code,
    redirect_uri: CALLBACK,
    client_id: 'penpot',
    client_secret: secret,
    ...extra,
  });
}

before(async () => {
  process.env.MOIDA_PENPOT_URL = PENPOT;
  api = await ApiClient.start();
  owner = await api.signIn();
  await api.useSiteUrl(owner);
  secret = api.service(OidcClient).secret();
});
after(() => api.close());

describe('안내 문서 · 공개 키', () => {
  test('서명 키가 없는 DB에서도 서버가 시작할 때 키를 만들어 jwks가 비지 않는다', async () => {
    await api.service(Database).sql`DELETE FROM account.oidc_keys`;
    await api.service(OidcService).ensureSigningKey();
    const { keys } = ok(await api.get('/oidc/jwks')) as { keys: PublicJwk[] };
    assert.ok(keys.length >= 1);
    const again = ok(await api.get('/oidc/jwks')) as { keys: PublicJwk[] };
    assert.equal(again.keys.length, keys.length);
  });

  test('issuer는 <사이트>/oidc, 끝점은 그 아래', async () => {
    const meta = ok(await api.get('/oidc/.well-known/openid-configuration'));
    assert.equal(meta.issuer, `${api.baseUrl}/oidc`);
    assert.equal(meta.token_endpoint, `${api.baseUrl}/oidc/token`);
    assert.deepEqual(meta.id_token_signing_alg_values_supported, ['RS256']);
  });
});

describe('서명 키', () => {
  test('토큰을 한 번도 바꾸기 전에도 서버가 시작할 때 만든 키가 jwks에 하나 이상 있고, 다시 읽어도 같다', async () => {
    const first = ok(await api.get('/oidc/jwks')) as { keys: PublicJwk[] };
    assert.ok(first.keys.length >= 1, '서명 키');
    const again = ok(await api.get('/oidc/jwks')) as { keys: PublicJwk[] };
    assert.deepEqual(again.keys, first.keys);
  });
});

describe('관리자 로그인', () => {
  test('코드 → 토큰: 서명이 공개 키로 맞고, ID 토큰에 nonce · 메일, userinfo가 같은 사람', async () => {
    const back = await authorize(owner);
    assert.equal(back.get('state'), 'st-1');
    assert.equal(back.get('iss'), `${api.baseUrl}/oidc`);
    const tokens = ok(await exchange(back.get('code') ?? ''));
    assert.equal(tokens.token_type, 'Bearer');
    assert.equal(tokens.expires_in, 300);
    const { keys } = ok(await api.get('/oidc/jwks')) as { keys: PublicJwk[] };
    const id = Jws.verify(tokens.id_token, keys);
    assert.ok(id, 'ID 토큰 서명');
    assert.equal(id.iss, `${api.baseUrl}/oidc`);
    assert.equal(id.aud, 'penpot');
    assert.equal(id.nonce, 'n-1');
    assert.equal(id.email, ApiClient.OWNER_LOGIN);
    assert.match(String(id.sub), /^owner:/);
    const me = ok(
      await api.request('GET', '/oidc/userinfo', TestUser.visitor, undefined, {
        authorization: `Bearer ${tokens.access_token}`,
      }),
    );
    assert.equal(me.sub, id.sub);
    assert.equal(me.email_verified, true);
    // ID 토큰은 접근 토큰이 아니다
    const wrong = await api.request('GET', '/oidc/userinfo', TestUser.visitor, undefined, {
      authorization: `Bearer ${tokens.id_token}`,
    });
    assert.equal(wrong.status, 401, wrong.text);
  });

  test('코드는 한 번만, 돌아올 주소가 다르면 거절', async () => {
    const code = (await authorize(owner)).get('code') ?? '';
    assert.equal(
      (await exchange(code, { redirect_uri: `${PENPOT}/other` })).json().error,
      'invalid_grant',
    );
    ok(await exchange(code));
    const again = await exchange(code);
    assert.equal(again.status, 400, again.text);
    assert.equal(again.json().error, 'invalid_grant');
  });

  test('토큰 단계 실패는 까닭을 로그로 남기고 비밀은 남기지 않는다', async () => {
    const warn = mock.method(Logger.prototype, 'warn', () => undefined);
    try {
      const bad = await exchange((await authorize(owner)).get('code') ?? '', {
        client_secret: 'nope-secret',
      });
      assert.equal(bad.json().error, 'invalid_client');
      const [row] = await api.service(Database).sql<{ login: string }[]>`
        SELECT login FROM account.users ORDER BY created_at LIMIT 1`;
      const login = String(row?.login);
      await api.service(Database).sql`UPDATE account.users SET login = 'owner-without-mail'`;
      try {
        const code = (await authorize(owner)).get('code') ?? '';
        assert.equal((await exchange(code)).json().error, 'invalid_grant');
      } finally {
        await api.service(Database).sql`UPDATE account.users SET login = ${login}`;
      }
      const lines = warn.mock.calls.map((c) => String(c.arguments[0]));
      assert.ok(lines.some((l) => l.includes('invalid_client')));
      assert.ok(lines.some((l) => l.includes('invalid_grant') && l.includes('메일')));
      assert.ok(!lines.some((l) => l.includes('nope-secret')));
    } finally {
      warn.mock.restore();
    }
  });

  test('만료된 코드는 거절', async () => {
    const code = (await authorize(owner)).get('code') ?? '';
    const hash = createHash('sha256').update(code).digest('hex');
    await api.service(Database).sql`
      UPDATE account.oidc_codes SET expires_at = now() - interval '1 second' WHERE code_hash = ${hash}`;
    assert.equal((await exchange(code)).json().error, 'invalid_grant');
  });

  test('클라이언트 비밀: Basic 머리글도 받고, 틀리면 401 invalid_client', async () => {
    const code = (await authorize(owner)).get('code') ?? '';
    const bad = await exchange(code, { client_secret: 'nope' });
    assert.equal(bad.status, 401, bad.text);
    assert.equal(bad.json().error, 'invalid_client');
    const basic = await fetch(`${api.baseUrl}/oidc/token`, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        authorization: `Basic ${Buffer.from(`penpot:${secret}`).toString('base64')}`,
      },
      body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: CALLBACK }),
    });
    assert.equal(basic.status, 200, await basic.text());
  });

  test('PKCE: 요청에 challenge가 있으면 맞는 verifier가 있어야', async () => {
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const pkce = { code_challenge: challenge, code_challenge_method: 'S256' };
    const missing = (await authorize(owner, pkce)).get('code') ?? '';
    assert.equal((await exchange(missing)).json().error, 'invalid_grant');
    const code = (await authorize(owner, pkce)).get('code') ?? '';
    ok(await exchange(code, { code_verifier: verifier }));
  });

  test('모르는 클라이언트 · 돌아올 주소는 돌려보내지 않고 400', async () => {
    const res = await api.get(authorizePath({ redirect_uri: 'https://evil.example/cb' }), owner);
    assert.equal(res.status, 400, res.text);
    assert.equal(res.location, null);
    assert.equal((await api.get(authorizePath({ client_id: 'other' }), owner)).status, 400);
  });
});

describe('로그인 없음', () => {
  test('로그인이 없으면 관리자 로그인 화면으로, 돌아올 곳은 이 승인 요청', async () => {
    const res = await api.get(authorizePath());
    assert.equal(res.status, 302);
    const to = new URL(res.location ?? '', api.baseUrl);
    assert.equal(to.pathname, '/login');
    assert.ok(to.searchParams.get('return')?.startsWith('/oidc/authorize?'));
  });
});

describe('Moda 에이전트 (W3f-0)', () => {
  test('로그인 표가 붙은 승인 요청은 쿠키 없이 그 공간의 Moda로, 표는 한 번만 · 틀린 표는 access_denied', async () => {
    const [space] = await api.service(Database).sql<{ id: string }[]>`
      SELECT id FROM account.spaces ORDER BY created_at LIMIT 1`;
    const spaceId = String(space?.id);
    const logins = api.service(AgentLogins);
    const ticket = logins.issue(spaceId, new Date());
    const back = await authorize(TestUser.visitor, { agent_ticket: ticket });
    const tokens = ok(await exchange(back.get('code') ?? ''));
    const { keys } = ok(await api.get('/oidc/jwks')) as { keys: PublicJwk[] };
    const id = Jws.verify(tokens.id_token, keys);
    assert.equal(id?.sub, `agent:${spaceId}`);
    assert.equal(id?.email, AgentLogins.MODA_EMAIL);
    assert.equal(id?.name, AgentLogins.MODA_NAME);
    const me = ok(
      await api.request('GET', '/oidc/userinfo', TestUser.visitor, undefined, {
        authorization: `Bearer ${tokens.access_token}`,
      }),
    );
    assert.equal(me.email, AgentLogins.MODA_EMAIL);
    // 같은 표는 다시 쓰지 못한다. 관리자 쿠키가 있어도 표가 붙으면 표로만 본다
    const again = await authorize(owner, { agent_ticket: ticket });
    assert.equal(again.get('error'), 'access_denied');
    assert.equal(again.get('code'), null);
    assert.equal(
      (await authorize(owner, { agent_ticket: 'x'.repeat(43) })).get('error'),
      'access_denied',
    );
    // 만료된 표
    const old = logins.issue(spaceId, new Date(Date.now() - AgentLogins.TTL_MS - 1000));
    assert.equal(
      (await authorize(TestUser.visitor, { agent_ticket: old })).get('error'),
      'access_denied',
    );
  });
});
