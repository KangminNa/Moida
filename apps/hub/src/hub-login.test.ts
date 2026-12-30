import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { HubLogin, LoginError, MEMORY_PROFILE } from './hub-login';

// 허브 로그인: 가짜 서버(OAuth)로 등록 → 승인 → 토큰 → 새로 받기를 본다

let server: Server;
let site = '';
/** 가짜 서버가 줄 권한 (옛 서버를 흉내 내려면 바꾼다) */
let scope = 'hub sessions delegate run';
/** 앱이 요청해야 하는 권한 */
let asked = 'hub';
let refreshCount = 0;
let refreshRefused = false;
/** 가짜 서버가 알려 줄 승인 주소. 비우면 제 것 */
let authorize = '';
/** 새로 받는 동안 끼어들 일 */
let refreshing: () => void = () => {};

before(async () => {
  server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', site);
    let body = '';
    for await (const chunk of req) body += chunk;
    const reply = (status: number, value: object) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(value));
    };
    if (url.pathname === '/.well-known/oauth-authorization-server')
      return reply(200, {
        issuer: site,
        registration_endpoint: `${site}/oauth/register`,
        authorization_endpoint: authorize || `${site}/oauth/authorize`,
        token_endpoint: `${site}/oauth/token`,
      });
    if (url.pathname === '/oauth/register') return reply(201, { client_id: 'client-1' });
    if (url.pathname === '/oauth/authorize') {
      assert.equal(url.searchParams.get('scope'), asked);
      const back = new URL(url.searchParams.get('redirect_uri') ?? '');
      back.searchParams.set('code', 'code-1');
      back.searchParams.set('state', url.searchParams.get('state') ?? '');
      res.writeHead(302, { location: back.toString() }).end();
      return;
    }
    if (url.pathname === '/oauth/token') {
      const form = new URLSearchParams(body);
      if (form.get('grant_type') === 'authorization_code')
        return reply(200, { access_token: 'a1', refresh_token: 'r1', expires_in: 3600, scope });
      if (refreshRefused) return reply(400, { error: 'invalid_grant' });
      refreshCount++;
      refreshing();
      assert.equal(form.get('refresh_token'), 'r1');
      return reply(200, { access_token: `a${refreshCount + 1}`, expires_in: 3600, scope });
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  site = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => server.close());

/** 브라우저 대신: 승인 주소를 열면 돌아갈 주소까지 따라간다 */
const browser = (url: string) => void fetch(url);

test('로그인하면 열쇠를 0600 파일에 두고, 끝나 가면 새로 받는다', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'hub-login-')), 'hub.json');
  const login = new HubLogin(file, browser, 5000);
  const said: string[] = [];
  const credential = await login.login(site, '내 맥', (line) => said.push(line));
  assert.equal(credential.accessToken, 'a1');
  assert.match(said[0] ?? '', /승인해 주세요/);
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).refreshToken, 'r1');

  assert.equal(await login.token(), 'a1');
  // 끝나기 5분 전부터 새로 받는다. 새 refresh_token이 없으면 앞의 것을 그대로 둔다
  assert.equal(await login.token(Date.now() + 56 * 60_000), 'a2');
  assert.equal(refreshCount, 1);
  assert.equal(login.read()?.refreshToken, 'r1');

  refreshRefused = true;
  await assert.rejects(login.token(Date.now() + 120 * 60_000), LoginError);
  refreshRefused = false;
});

test('서버가 웹 주소가 아닌 승인 주소를 알려 주면 열지 않는다', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'hub-login-')), 'hub.json');
  const opened: string[] = [];
  const login = new HubLogin(file, (url) => opened.push(url), 5000);
  try {
    for (const url of ['file:///C:/Windows/System32/calc.exe', 'search-ms:query=x']) {
      authorize = url;
      await assert.rejects(
        login.login(site, '내 맥', () => {}),
        /웹 주소가 아니에요/,
        url,
      );
    }
  } finally {
    authorize = '';
  }
  assert.deepEqual(opened, []);
});

test('한꺼번에 물어도 새로 받기는 한 번이고, 그사이 로그아웃했으면 파일을 되살리지 않는다', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'hub-login-')), 'hub.json');
  const login = new HubLogin(file, browser, 5000);
  await login.login(site, '내 맥', () => {});
  const soon = Date.now() + 56 * 60_000;
  const before = refreshCount;
  const got = await Promise.all([login.token(soon), login.token(soon), login.token(soon)]);
  assert.equal(refreshCount, before + 1, '두 번 내밀면 서버가 훔친 것으로 본다');
  assert.equal(new Set(got).size, 1);
  assert.equal(login.read()?.accessToken, got[0]);

  await login.login(site, '내 맥', () => {});
  refreshing = () => login.forget();
  try {
    await login.token(soon);
  } finally {
    refreshing = () => {};
  }
  assert.equal(login.read(), null);
  // 실패도 기억하지 않는다: 다음에 물으면 다시 받는다
  await login.login(site, '내 맥', () => {});
  refreshRefused = true;
  await assert.rejects(login.token(soon), LoginError);
  refreshRefused = false;
  assert.ok(await login.token(soon));
});

test('받은 권한이 허브 모양이 아니면 버린다', async () => {
  scope = 'read write';
  const file = join(mkdtempSync(join(tmpdir(), 'hub-login-')), 'hub.json');
  const login = new HubLogin(file, browser, 5000);
  await assert.rejects(
    login.login(site, '내 맥', () => {}),
    /모르는 버전/,
  );
  assert.equal(login.read(), null);
  scope = 'hub sessions write';
  await assert.rejects(
    login.login(site, '내 맥', () => {}),
    /모르는 버전/,
  );
  // 옛 서버(T7 전)의 허브 권한도 받는다
  scope = 'hub sessions';
  await login.login(site, '내 맥', () => {});
  assert.notEqual(login.read(), null);
  scope = 'hub sessions delegate run';
});

test('열쇠가 없으면 LoginError', async () => {
  const login = new HubLogin(join(tmpdir(), 'no-such-dir-hub', 'hub.json'), browser);
  await assert.rejects(login.token(), LoginError);
});

test('지난 세션 읽기 기기 (F1): memory만 요청하고, 다른 권한이 섞이면 버린다', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'hub-login-')), 'share.json');
  const login = new HubLogin(file, browser, 5000, MEMORY_PROFILE);
  const was = scope;
  asked = 'memory';
  try {
    scope = 'memory sessions';
    await assert.rejects(
      login.login(site, '내 맥', () => {}),
      LoginError,
    );
    assert.equal(login.read(), null);
    scope = 'memory';
    assert.equal((await login.login(site, '내 맥', () => {})).device, '내 맥');
    assert.equal(statSync(file).mode & 0o777, 0o600);
  } finally {
    scope = was;
    asked = 'hub';
  }
});
