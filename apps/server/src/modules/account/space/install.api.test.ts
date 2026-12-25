import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ApiClient, TestUser } from '../../../testing/api-client';
import { Database, SystemActor, Unauthenticated, VisitorActor } from '../../platform';
import { WebSession } from '../owner/owner';
import { OwnerService } from '../owner/owner.service';

// 설치 마법사와 주인 로그인 (M1 A, 비밀번호). 빈 서버 → 설치 코드 → 주인 계정(바로 로그인) → 그 뒤로는 아이디·비밀번호.
// 이 파일은 계정 데이터를 비우고 처음 설치부터 시작한다.

const LOGIN = ApiClient.OWNER_LOGIN;
const PASSWORD = ApiClient.OWNER_PASSWORD;
let api: ApiClient;
let browser: TestUser;
let owner: TestUser;

before(async () => {
  api = await ApiClient.start();
  await api.service(Database).sql`
    TRUNCATE account.web_sessions, account.login_links, account.space_members, account.users,
             account.settings, account.spaces CASCADE`;
});
after(() => api.close());

describe('처음 설치', () => {
  test('빈 서버는 설치 전이고, 첫 단계는 설치 코드', async () => {
    assert.deepEqual((await api.get('/api/install')).json(), { installed: false, step: 'code' });
    assert.equal((await api.get('/api/space')).json().installed, false);
  });

  test('설치 코드가 틀리면 403, 통행증 없이 주인 계정을 만들면 401', async () => {
    const wrong = await api.request('POST', '/api/install/verify', TestUser.visitor, {
      code: 'AAAA-AAAA',
    });
    assert.equal(wrong.status, 403);
    assert.deepEqual(wrong.json(), {
      code: 'forbidden',
      message: '맞지 않는 설치 코드예요',
      scope: 'install',
    });
    const noPass = await api.request('POST', '/api/install/owner', TestUser.visitor, {
      email: LOGIN,
      password: PASSWORD,
    });
    assert.equal(noPass.status, 401);
  });

  test('설치 코드가 맞으면 통행증 쿠키, 다음 단계는 주인 계정', async () => {
    const res = await api.request('POST', '/api/install/verify', TestUser.visitor, {
      code: api.installCode().toLowerCase().replace('-', ' '),
    });
    assert.equal(res.status, 200);
    assert.deepEqual(res.json(), { verified: true, expiresIn: 600 });
    browser = new TestUser(res.cookies());
    assert.ok(browser.cookies.moida_install);
    assert.equal((await api.get('/api/install', browser)).json().step, 'owner');
  });

  test('메일 모양이 틀리거나 비밀번호가 짧거나 메일(@ 앞)과 같으면 400 (어느 칸인지)', async () => {
    const cases: [object, string][] = [
      [{ email: 'owner-name', password: PASSWORD }, 'email'],
      [{ email: LOGIN, password: 'short' }, 'password'],
      [{ email: 'owner-name@example.com', password: 'OWNER-NAME' }, 'password'],
    ];
    for (const [body, field] of cases) {
      const res = await api.request('POST', '/api/install/owner', browser, body);
      assert.equal(res.status, 400, JSON.stringify(body));
      assert.deepEqual(Object.keys(res.json().fields as object), [field]);
    }
  });

  test('주인 계정을 만들면 바로 로그인되고 설치가 끝난다. 비밀번호 원문은 어디에도 없다', async () => {
    const res = await api.request('POST', '/api/install/owner', browser, {
      email: ' Owner@Example.com ',
      password: PASSWORD,
    });
    assert.equal(res.status, 200);
    const cookies = res.cookies();
    assert.ok(cookies.moida_session);
    assert.equal(cookies.moida_install, '', '통행증은 다 썼으니 지운다');
    owner = new TestUser({ moida_session: cookies.moida_session ?? '' });
    const { id, ...me } = (await api.get('/api/auth/me', owner)).json() as { id: string };
    assert.match(id, /^[0-9a-f-]{36}$/);
    assert.deepEqual(me, {
      role: 'admin',
      login: 'owner@example.com',
      displayName: null,
      name: 'owner',
      version: 1,
    });
    assert.deepEqual((await api.get('/api/install')).json(), { installed: true, step: 'done' });
    const [row] = await api.service(Database).sql`
      SELECT password_hash FROM account.users WHERE login = 'owner@example.com'`;
    assert.match(String(row?.password_hash), /^scrypt\$/);
    assert.equal(String(row?.password_hash).includes(PASSWORD), false);
  });
});

describe('설치가 끝난 뒤', () => {
  test('설치 코드를 다시 넣거나 주인 계정을 또 만들면 409', async () => {
    const code = await api.request('POST', '/api/install/verify', TestUser.visitor, {
      code: api.installCode(),
    });
    assert.equal(code.status, 409);
    const again = await api.request('POST', '/api/install/owner', browser, {
      email: 'second@example.com',
      password: 'another-password',
    });
    assert.equal(again.status, 409);
  });

  test('비밀번호가 틀려도, 없는 아이디여도 같은 401 문구', async () => {
    const wrong = await api.login(LOGIN, 'wrong-password');
    const nobody = await api.login('nobody', PASSWORD);
    assert.equal(wrong.status, 401);
    assert.equal(nobody.status, 401);
    assert.deepEqual(wrong.json(), nobody.json());
    assert.equal(wrong.json().message, '맞지 않는 메일이나 비밀번호예요');
  });

  test('관리자는 메일 · 비밀번호로 로그인한다 (대문자로 넣어도 된다)', async () => {
    const res = await api.login('OWNER@Example.com', PASSWORD);
    assert.equal(res.status, 200);
    assert.ok(res.cookies().moida_session);
  });

  test('사이트 주소를 정하기 전에는 요청이 온 주소(앞의 프록시가 넘긴 주소 포함)로 연 화면만 쓸 수 있다', async () => {
    // 막히지 않으면 version이 맞지 않아 409가 난다
    const stale = { name: '옛 화면', version: 9999 };
    const self = { origin: api.baseUrl, 'sec-fetch-site': 'same-origin' };
    assert.equal((await api.request('PUT', '/api/space', owner, stale, self)).status, 409);
    const proxied = { origin: 'http://localhost:3000', 'x-forwarded-host': 'localhost:3000' };
    assert.equal((await api.request('PUT', '/api/space', owner, stale, proxied)).status, 409);
    const evil = await api.request('PUT', '/api/space', owner, stale, {
      origin: 'https://evil.example',
    });
    assert.equal(evil.status, 403);
    assert.equal(evil.json().message, '이 서버에서 연 화면에서만 바꿀 수 있어요');
  });
});

describe('사이트 정보', () => {
  test('방문자는 바꿀 수 없고(403), 주인은 version을 맞춰 이름·소개·사이트 주소를 바꾼다', async () => {
    const { version } = (await api.get('/api/space')).json() as { id: string; version: number };
    const visitor = await api.request('PUT', '/api/space', TestUser.visitor, {
      name: '해킹',
      version,
    });
    assert.equal(visitor.status, 403);
    const res = await api.request('PUT', '/api/space', owner, {
      name: ' 돌무더기 ',
      description: '작업 기록',
      siteUrl: 'https://blog.example.com/',
      version,
    });
    assert.equal(res.status, 200);
    assert.deepEqual(res.json(), {
      name: '돌무더기',
      description: '작업 기록',
      tagline: '',
      about: '',
      highlights: '',
      naming: '',
      siteUrl: 'https://blog.example.com',
      sourceUrl: null,
      installed: true,
      version: version + 1,
      hostedApps: false,
      logoUrl: null,
    });
  });

  test('소개를 비우면 지워지고, 사이트 주소를 비우면 그대로 둔다', async () => {
    const { version } = (await api.get('/api/space')).json() as { id: string; version: number };
    const res = await api.request('PUT', '/api/space', owner, {
      name: '돌무더기',
      description: '',
      siteUrl: '',
      version,
    });
    assert.equal(res.status, 200);
    assert.equal(res.json().description, '');
    assert.equal(res.json().siteUrl, 'https://blog.example.com');
  });

  test('스토어 소개(한 줄 · 글): 보내면 저장해 방문자도 보고, 보내지 않으면 그대로 (2026-11-26)', async () => {
    const put = async (body: Record<string, unknown>) => {
      const { version } = (await api.get('/api/space')).json() as { id: string; version: number };
      const res = await api.request('PUT', '/api/space', owner, {
        name: '돌무더기',
        version,
        ...body,
      });
      assert.equal(res.status, 200, res.text);
      return res.json() as { tagline: string; about: string };
    };
    const saved = await put({
      tagline: '  여러 사이트를 함께 운영해요 ',
      about: '## 하는 일\n- 서버',
    });
    assert.equal(saved.tagline, '여러 사이트를 함께 운영해요');
    const seen = (await api.get('/api/space')).json() as { tagline: string; about: string };
    assert.deepEqual(
      [seen.tagline, seen.about],
      ['여러 사이트를 함께 운영해요', '## 하는 일\n- 서버'],
    );
    assert.equal(
      (await put({ description: '작업 기록' })).about,
      '## 하는 일\n- 서버',
      '보내지 않으면 그대로',
    );
    const lines = await put({ highlights: '오픈소스: 누구나 받아 쓴다\n여러 사이트: 한 서버에서' });
    assert.equal(
      (lines as { highlights?: string }).highlights,
      '오픈소스: 누구나 받아 쓴다\n여러 사이트: 한 서버에서',
    );
    const named = await put({ naming: '모이다에서 왔다' });
    assert.equal((named as { naming?: string }).naming, '모이다에서 왔다');
    assert.equal((await put({ tagline: '', about: '' })).tagline, '', '빈 글이면 지운다');
    const { version } = (await api.get('/api/space')).json() as { id: string; version: number };
    const long = await api.request('PUT', '/api/space', owner, {
      name: '돌무더기',
      version,
      tagline: 'x'.repeat(121),
    });
    assert.equal(long.status, 400);
  });

  test('소스 코드 주소 (2026-11-29): https 저장소만, 방문자도 보고, 보내지 않으면 그대로 · 빈 글이면 지운다', async () => {
    const put = async (body: Record<string, unknown>) => {
      const { version } = (await api.get('/api/space')).json() as { id: string; version: number };
      return api.request('PUT', '/api/space', owner, { name: '돌무더기', version, ...body });
    };
    const visitor = await api.request('PUT', '/api/space', TestUser.visitor, {
      name: '남',
      sourceUrl: 'https://github.com/evil/x',
      version: 1,
    });
    assert.equal(visitor.status, 403);
    const saved = await put({ sourceUrl: ' https://github.com/me/moida.git/ ' });
    assert.equal(saved.status, 200, saved.text);
    assert.equal((saved.json() as { sourceUrl: string }).sourceUrl, 'https://github.com/me/moida');
    const seen = (await api.get('/api/space')).json() as { sourceUrl: string | null };
    assert.equal(seen.sourceUrl, 'https://github.com/me/moida', '방문자의 첫 화면이 읽는다');
    const kept = await put({ description: '작업 기록' });
    assert.equal((kept.json() as { sourceUrl: string }).sourceUrl, 'https://github.com/me/moida');
    for (const bad of [
      'http://github.com/me/moida',
      'http://localhost:3000/x',
      'ftp://x',
      'https://x?y=1',
    ])
      assert.equal((await put({ sourceUrl: bad })).status, 422, bad);
    const cleared = await put({ sourceUrl: '' });
    assert.equal(
      (cleared.json() as { sourceUrl: string | null }).sourceUrl,
      null,
      '빈 글이면 지운다',
    );
  });

  test('주소 모양이 아니면 422, 그사이 바뀐 것을 모르고 저장하면 409', async () => {
    const { version } = (await api.get('/api/space')).json() as { id: string; version: number };
    const bad = await api.request('PUT', '/api/space', owner, {
      name: '돌무더기',
      siteUrl: 'ftp://x',
      version,
    });
    assert.equal(bad.status, 422);
    const stale = await api.request('PUT', '/api/space', owner, { name: '옛 화면', version: 1 });
    assert.equal(stale.status, 409);
  });

  test('사이트 주소는 https만. 이 컴퓨터 안의 주소(localhost 등)만 http도 된다', async () => {
    const put = async (siteUrl: string) => {
      const { version } = (await api.get('/api/space')).json() as { id: string; version: number };
      return api.request('PUT', '/api/space', owner, { name: '돌무더기', siteUrl, version });
    };
    for (const lan of ['http://192.168.0.10:3000', 'http://blog.example.com']) {
      const res = await put(lan);
      assert.equal(res.status, 422, lan);
      assert.equal(res.json().message, 'https 주소만 쓸 수 있어요 (localhost는 http도 가능)');
    }
    for (const local of [
      'http://localhost:3000',
      'http://127.0.0.1:4000',
      'http://[::1]:3000',
      'http://moida.localhost',
    ])
      assert.equal((await put(local)).status, 200, local);
    assert.equal((await put('https://blog.example.com')).status, 200);
  });
});

describe('표시 이름과 로고', () => {
  // 1×1 PNG (형식은 앞부분으로 본다)
  const PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  );
  const putLogo = (version: unknown, body: Buffer, type: string, as: TestUser = owner) =>
    fetch(`${api.baseUrl}/api/space/logo?version=${version}`, {
      method: 'PUT',
      headers: {
        'content-type': type,
        ...(as.cookies.moida_session
          ? { cookie: `moida_session=${as.cookies.moida_session}` }
          : {}),
      },
      body,
    });

  test('이름: 주인만 정하고, 비우면 아이디로 돌아간다. 낡은 version은 409, 40자를 넘으면 422', async () => {
    const me = (await api.get('/api/auth/me', owner)).json() as { id: string; version: number };
    const visitor = await api.request('PUT', '/api/auth/me/profile', TestUser.visitor, {
      displayName: '남',
      version: me.version,
    });
    assert.equal(visitor.status, 403);
    const named = await api.request('PUT', '/api/auth/me/profile', owner, {
      displayName: '  나 강민  ',
      version: me.version,
    });
    assert.equal(named.status, 200, named.text);
    assert.deepEqual(named.json(), {
      id: me.id,
      role: 'admin',
      login: 'owner@example.com',
      displayName: '나 강민',
      name: '나 강민',
      version: me.version + 1,
    });
    const stale = await api.request('PUT', '/api/auth/me/profile', owner, {
      displayName: '다른 이름',
      version: me.version,
    });
    assert.equal(stale.status, 409);
    const long = await api.request('PUT', '/api/auth/me/profile', owner, {
      displayName: '가'.repeat(41),
      version: me.version + 1,
    });
    assert.equal(long.status, 422);
    const cleared = await api.request('PUT', '/api/auth/me/profile', owner, {
      displayName: '',
      version: me.version + 1,
    });
    assert.deepEqual(
      [cleared.json().displayName, cleared.json().name],
      [null, 'owner'],
      '비우면 메일의 @ 앞',
    );
  });

  test('로고: 주인만 올리고 누구나 본다. 그림이 아니면 415, 1MB를 넘으면 413, 빼면 404', async () => {
    let { version } = (await api.get('/api/space')).json() as { id: string; version: number };
    assert.equal((await putLogo(version, PNG, 'image/png', TestUser.visitor)).status, 403);
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    );
    assert.equal((await putLogo(version, svg, 'image/svg+xml')).status, 415, 'SVG는 받지 않는다');
    const big = Buffer.concat([PNG, Buffer.alloc(1024 * 1024)]);
    assert.equal((await putLogo(version, big, 'image/png')).status, 413);
    assert.equal((await putLogo('x', PNG, 'image/png')).status, 400);

    const up = await putLogo(version, PNG, 'image/png');
    assert.equal(up.status, 200, await up.clone().text());
    const space = (await up.json()) as { logoUrl: string; version: number };
    assert.match(space.logoUrl, /^\/api\/space\/logo\?v=[0-9a-f]{12}$/);
    assert.equal((await putLogo(version, PNG, 'image/png')).status, 409, '낡은 version');
    version = space.version;

    const seen = await fetch(`${api.baseUrl}${space.logoUrl}`);
    assert.equal(seen.status, 200, '방문자도 본다 (블로그 머리)');
    assert.equal(seen.headers.get('content-type'), 'image/png');
    assert.equal(seen.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(seen.headers.get('content-security-policy'), 'sandbox');
    assert.deepEqual(Buffer.from(await seen.arrayBuffer()), PNG);
    assert.equal((await api.get('/api/space')).json().logoUrl, space.logoUrl);

    const visitor = await api.request('POST', '/api/space/logo/delete', TestUser.visitor, {
      version,
    });
    assert.equal(visitor.status, 403);
    const removed = await api.request('POST', '/api/space/logo/delete', owner, { version });
    assert.equal(removed.status, 200, removed.text);
    assert.equal(removed.json().logoUrl, null);
    assert.equal((await fetch(`${api.baseUrl}/api/space/logo`)).status, 404);
  });
});

describe('보안 머리글과 쓰기 요청 출처', () => {
  test('서버 응답은 캐시에 남지 않고, 서버 종류를 알리지 않는다', async () => {
    const res = await api.get('/api/space');
    assert.equal(res.header('cache-control'), 'no-store');
    assert.equal(res.header('x-content-type-options'), 'nosniff');
    assert.equal(res.header('x-powered-by'), null);
  });

  test('로그인 쿠키는 HttpOnly · SameSite=Lax. 앞단 프록시가 https를 알리거나 사이트 주소(MOIDA_WEB_URL)가 https면 Secure (웹 보안 S2)', async () => {
    const before = process.env.MOIDA_WEB_URL;
    const cookieOf = async (site: string, headers: Record<string, string> = {}) => {
      process.env.MOIDA_WEB_URL = site;
      const res = await api.request(
        'POST',
        '/api/auth/login',
        TestUser.visitor,
        { login: LOGIN, password: PASSWORD },
        headers,
      );
      assert.equal(res.status, 200, res.text);
      return String(res.header('set-cookie'));
    };
    try {
      const plain = await cookieOf('http://localhost:3000');
      assert.match(plain, /HttpOnly/);
      assert.match(plain, /SameSite=Lax/i);
      assert.doesNotMatch(plain, /Secure/, '개발(http)에서는 붙이지 않는다');
      const proxied = await cookieOf('http://localhost:3000', { 'x-forwarded-proto': 'https' });
      assert.match(proxied, /Secure/, '이 컴퓨터의 프록시가 https를 알리면');
      assert.match(await cookieOf('https://blog.example'), /Secure/, '사이트 주소가 https면 늘');
    } finally {
      if (before === undefined) delete process.env.MOIDA_WEB_URL;
      else process.env.MOIDA_WEB_URL = before;
    }
  });

  test('다른 사이트가 주인의 로그인 쿠키로 보낸 쓰기 요청은 403 (origin)', async () => {
    // 막히지 않으면 옛 version이라 409가 난다
    const stale = { name: '옛 화면', version: 1 };
    const cases: [string, Record<string, string>][] = [
      ['다른 Origin', { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' }],
      ['Origin 없이 cross-site', { 'sec-fetch-site': 'cross-site' }],
      [
        '같은 사이트의 다른 주소',
        { origin: 'https://other.example.com', 'sec-fetch-site': 'same-site' },
      ],
      ['https가 아닌 같은 주소', { origin: 'http://blog.example.com' }],
    ];
    for (const [name, headers] of cases) {
      const res = await api.request('PUT', '/api/space', owner, stale, headers);
      assert.equal(res.status, 403, name);
      assert.deepEqual(res.json(), {
        code: 'forbidden',
        scope: 'origin',
        message: '사이트 주소(https://blog.example.com)로 연 화면에서만 바꿀 수 있어요',
      });
    }
  });

  test('사이트 주소로 연 화면, 브라우저가 아닌 요청, 읽기는 그대로', async () => {
    const stale = { name: '옛 화면', version: 1 };
    const same = { origin: 'https://blog.example.com', 'sec-fetch-site': 'same-origin' };
    assert.equal((await api.request('PUT', '/api/space', owner, stale, same)).status, 409);
    assert.equal((await api.request('PUT', '/api/space', owner, stale)).status, 409, 'Origin 없음');
    // 사이트 주소와 다른 주소로 연 콘솔 (새 도메인으로 옮기는 중): 브라우저가 같은 출처라고 밝히면 통과 (2026-11-26)
    const moved = { origin: new URL(api.baseUrl).origin, 'sec-fetch-site': 'same-origin' };
    assert.equal((await api.request('PUT', '/api/space', owner, stale, moved)).status, 409);
    const notSelf = { origin: 'https://other.example.com', 'sec-fetch-site': 'same-origin' };
    assert.equal(
      (await api.request('PUT', '/api/space', owner, stale, notSelf)).status,
      403,
      '이 요청이 온 주소가 아니면 same-origin이라도 막는다',
    );
    const evil = { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' };
    assert.equal((await api.request('GET', '/api/space', owner, undefined, evil)).status, 200);
    // 쿠키가 없어도 다른 사이트의 화면이 보낸 쓰기는 출처에서 막는다 (남의 로그인을 심지 못하게, 2026-12-25)
    const planted = await api.request('PUT', '/api/space', TestUser.visitor, stale, evil);
    assert.equal(planted.status, 403);
    assert.equal(planted.json().scope, 'origin');
    const visitor = await api.request('PUT', '/api/space', TestUser.visitor, stale, same);
    assert.equal(visitor.json().scope, 'owner', '이 사이트의 화면이면 권한이 막는다');
  });
});

describe('비밀번호 바꾸기', () => {
  test('지금 비밀번호가 틀리면 401, 새 비밀번호가 짧으면 400 (next 칸)', async () => {
    const wrong = await api.request('PUT', '/api/auth/password', owner, {
      current: 'not-the-password',
      next: 'a-new-long-password',
    });
    assert.equal(wrong.status, 401);
    const short = await api.request('PUT', '/api/auth/password', owner, {
      current: PASSWORD,
      next: 'short',
    });
    assert.equal(short.status, 400);
    assert.deepEqual(Object.keys(short.json().fields as object), ['next']);
  });

  test('바꾸면 지금 로그인만 남고 다른 로그인은 끝난다. 새 비밀번호로만 로그인된다', async () => {
    const other = new TestUser({
      moida_session: (await api.login(LOGIN, PASSWORD)).cookies().moida_session ?? '',
    });
    assert.equal((await api.get('/api/auth/me', other)).status, 200);
    const res = await api.request('PUT', '/api/auth/password', owner, {
      current: PASSWORD,
      next: 'a-new-long-password',
    });
    assert.equal(res.status, 200);
    assert.equal((await api.get('/api/auth/me', owner)).status, 200, '바꾼 사람은 그대로');
    assert.equal((await api.get('/api/auth/me', other)).status, 401, '다른 로그인은 끝남');
    assert.equal((await api.login(LOGIN, PASSWORD)).status, 401);
    assert.equal((await api.login(LOGIN, 'a-new-long-password')).status, 200);
  });

  test('명령줄에서 다시 정하면 모든 로그인이 끝나고, 다른 곳에서는 부를 수 없다', async () => {
    const owners = api.service(OwnerService);
    await assert.rejects(owners.resetPassword(new VisitorActor(), PASSWORD), Unauthenticated);
    await owners.resetPassword(new SystemActor(), PASSWORD);
    assert.equal((await api.get('/api/auth/me', owner)).status, 401);
    const back = await api.login(LOGIN, PASSWORD);
    assert.equal(back.status, 200);
    owner = new TestUser({ moida_session: back.cookies().moida_session ?? '' });
  });
});

describe('로그아웃과 시도 제한', () => {
  test('로그아웃하면 그 쿠키로는 주인이 아니다', async () => {
    const extra = (await api.login(LOGIN, PASSWORD)).cookies().moida_session;
    const session = new TestUser({ moida_session: extra ?? '' });
    assert.equal((await api.request('POST', '/api/auth/logout', session)).status, 200);
    assert.equal((await api.get('/api/auth/me', session)).status, 401);
    assert.equal((await api.get('/api/auth/me', owner)).status, 200, '다른 로그인은 그대로');
  });

  test('로그인은 마지막으로 쓴 날부터 30일: 쓰면 끝나는 날이 늘고, 끝난 로그인은 되살아나지 않는다. 쿠키는 400일 (웹 UX U2)', async () => {
    const res = await api.login(LOGIN, PASSWORD);
    assert.match(String(res.header('set-cookie')), /Max-Age=34560000/, '400일');
    const token = res.cookies().moida_session ?? '';
    const session = new TestUser({ moida_session: token });
    const db = api.service(Database);
    const daysLeft = async () => {
      const [row] = await db.sql<{ days: number }[]>`
        SELECT extract(epoch FROM expires_at - now()) / 86400 AS days
        FROM account.web_sessions WHERE token_hash = ${WebSession.hash(token)}`;
      return Number(row?.days);
    };
    // 하루 남은 로그인을 쓰면 (이 로그인의 첫 요청이라 마지막 접근을 적는다) 다시 30일
    await db.sql`UPDATE account.web_sessions SET expires_at = now() + interval '1 day'
      WHERE token_hash = ${WebSession.hash(token)}`;
    assert.equal((await api.get('/api/auth/me', session)).status, 200);
    assert.ok((await daysLeft()) > 29.9, `남은 날 ${await daysLeft()}`);
    // 끝난 로그인은 주인이 아니고, 마지막 접근을 적어도 끝나는 날이 늘지 않는다
    await db.sql`UPDATE account.web_sessions SET expires_at = now() - interval '1 minute'
      WHERE token_hash = ${WebSession.hash(token)}`;
    assert.equal((await api.get('/api/auth/me', session)).status, 401);
    await api.service(OwnerService).seen(token, '', new Date(Date.now() + WebSession.SEEN_MS * 2));
    assert.ok((await daysLeft()) < 0, '되살아나지 않는다');
  });

  test('틀린 비밀번호를 거듭 넣으면 429, 그동안 맞는 비밀번호도 막힌다', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) statuses.push((await api.login(LOGIN, 'guess-guess-guess')).status);
    assert.equal(statuses.at(-1), 429);
    assert.equal((await api.login(LOGIN, PASSWORD)).status, 429);
  });

  test('설치 코드를 마구 넣으면 429', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      const res = await api.request('POST', '/api/install/verify', TestUser.visitor, {
        code: 'ZZZZ-ZZZZ',
      });
      statuses.push(res.status);
    }
    assert.equal(statuses.at(-1), 429);
  });
});
