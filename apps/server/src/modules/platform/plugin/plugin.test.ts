import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, describe, test } from 'node:test';
import { ApiClient } from '../../../testing/api-client';
import { OwnerActor, VisitorActor } from '../base/actor';
import { Database } from '../base/database';
import { Forbidden, RuleViolation, StaleVersion } from '../base/errors';
import { DomainEvent } from '../base/event';
import { Work } from '../base/operation';
import { SealedSecret, SecretBox } from '../base/secret-box';
import { SecretRotation } from '../base/secret-rotation';
import { Credentials } from '../directory/credentials';
import { PluginQuery } from './plugin.query';
import { PluginRepository } from './plugin.repository';
import { PluginService } from './plugin.service';
import { SiteOrigins } from './plugin-context';
import { PluginManifest } from './plugin-manifest';
import { PluginRegistry } from './plugin-registry';

// 플러그인 목록 파일 검사, 비밀값 암호화, DB에 저장하는 켜기·끄기·설정.

const db = new Database();
const box = SecretBox.fromEnv({ MOIDA_SECRET_KEY: SecretBox.newKey() });
const owner = new OwnerActor('s', 'u');
after(async () => {
  await db.sql`DELETE FROM platform.plugins WHERE name LIKE 'test-%'`;
  await db.onApplicationShutdown();
});

function makePlugin(
  root: string,
  name: string,
  manifest: object,
  files: readonly string[] = [],
): string {
  const dir = join(root, name);
  mkdirSync(join(dir, 'web'), { recursive: true });
  writeFileSync(join(dir, 'moida-plugin.json'), JSON.stringify(manifest));
  for (const f of files)
    writeFileSync(join(dir, f), 'export default function X() { return null; }');
  return dir;
}

const sample = (name: string) => ({
  name,
  version: '0.1.0',
  moida: '>=0.1',
  settings: {
    repoId: { label: '저장소 ID', type: 'text', required: true, public: true },
    token: { label: '토큰', type: 'secret', required: true },
    mode: { label: '모드', type: 'select', options: ['a', 'b'], default: 'a' },
    footer: { label: '바닥글', type: 'textarea' },
    site: { label: '바깥 주소', type: 'url' },
  },
});

describe('PluginManifest', () => {
  test('올바른 목록 파일을 읽는다', () => {
    const root = mkdtempSync(join(tmpdir(), 'moida-plugins-'));
    const m = PluginManifest.read(makePlugin(root, 'test-ok', sample('test-ok'), ['web/Box.tsx']));
    assert.equal(m.setting('token')?.isSecret, true);
    assert.equal(m.setting('mode')?.problemWith('c'), '모드: a, b 중 하나로 넣어 주세요');
    // 여러 줄은 textarea만 (2026-11-29). text는 한 줄
    assert.equal(m.setting('footer')?.problemWith('a\nb'), null);
    assert.equal(m.setting('repoId')?.problemWith('a\nb'), '저장소 ID: 한 줄로 넣어 주세요');
  });

  test('url 칸은 https://호스트[:포트]만, 개발용 http://localhost · 127.0.0.1은 받는다 (2026-11-29)', () => {
    const root = mkdtempSync(join(tmpdir(), 'moida-plugins-'));
    const m = PluginManifest.read(
      makePlugin(root, 'test-url', sample('test-url'), ['web/Box.tsx']),
    );
    const site = m.setting('site');
    for (const ok of [
      '',
      'https://moida.ai.kr',
      'https://moida.ai.kr/',
      'https://blog.example.com:8443',
      'http://localhost:3000',
      'http://127.0.0.1',
    ])
      assert.equal(site?.problemWith(ok), null, ok);
    for (const bad of [
      'http://mail.moida.ai.kr',
      'mail.moida.ai.kr',
      'https://moida.ai.kr/store',
      'https://moida.ai.kr?x=1',
      'https://moida.ai.kr#a',
      'https://user:pw@moida.ai.kr',
      'https://moida.ai.kr//',
      'ftp://moida.ai.kr',
      'http://localhost.evil.com',
    ])
      assert.equal(
        site?.problemWith(bad),
        '바깥 주소: https://로 시작하는 주소만 (경로 없이)',
        bad,
      );
  });

  test('moida.site(): 배포가 정한 웹 주소의 출처, 같은 호스트인지 (플러그인 API 0.20)', () => {
    const saved = [process.env.MOIDA_WEB_URL];
    process.env.MOIDA_WEB_URL = 'https://blog.example/admin';
    try {
      const site = SiteOrigins.fromEnv();
      assert.equal(site.web, 'https://blog.example');
      assert.equal(site.owns('https://blog.example/'), true);
      assert.equal(site.owns('http://blog.example'), true, '호스트로만 본다');
      assert.equal(site.owns('https://mail.blog.example'), false);
      assert.equal(site.owns(''), false);
    } finally {
      if (saved[0] === undefined) delete process.env.MOIDA_WEB_URL;
      else process.env.MOIDA_WEB_URL = saved[0];
    }
  });

  test('패키지가 남길 수 있는 이벤트: 자기 이름은 늘, task.task.requested는 task:request를 허락받았을 때만', () => {
    const root = mkdtempSync(join(tmpdir(), 'moida-plugins-'));
    const pkg = (name: string, uses: readonly string[]) => {
      const dir = join(root, name);
      mkdirSync(join(dir, 'server'), { recursive: true });
      mkdirSync(join(dir, 'migrations'));
      writeFileSync(join(dir, 'server/plugin.ts'), '');
      const json = { name, version: '0.1.0', moida: '>=0.2', server: 'server/plugin.ts' };
      return PluginManifest.read(
        makePlugin(root, name, { ...json, schema: 'test_pkg', uses: ['table', ...uses] }),
      );
    };
    const plain = pkg('test-emit-a', []);
    const asker = pkg('test-emit-b', ['task:request']);
    assert.equal(plain.emits('plugin.test_pkg.saved'), true);
    assert.equal(plain.emits('plugin.other.saved'), false, '다른 패키지의 이름');
    assert.equal(plain.emits('task.task.requested'), false);
    assert.equal(asker.emits('task.task.requested'), true);
    assert.equal(asker.emits('blog.post.published'), false, '코어 이벤트는 허락받은 것만');
    assert.match(PluginManifest.describeUse('task:request'), /작업을 맡겨요/);

    const work = new Work(undefined as never, 'test_pkg', (n) => plain.emits(n));
    assert.throws(
      () => work.record(new DomainEvent('task.task.requested', 1, 's', {})),
      /남길 수 없는 이벤트/,
    );
    work.record(new DomainEvent('plugin.test_pkg.saved', 1, 's', {}));
    assert.equal(work.events.length, 1);
  });

  test('옆 칸 화면(menu.aside)과 설정 묶음(group)을 읽는다 (플러그인 API 0.29 콘솔 U)', () => {
    const root = mkdtempSync(join(tmpdir(), 'moida-plugins-'));
    const manifest = {
      ...sample('test-aside'),
      uses: ['menu'],
      menu: { group: '기능', name: '옆', icon: 'site', page: 'web/Box.tsx', aside: 'web/Side.tsx' },
    };
    manifest.settings.token = { ...manifest.settings.token, group: '연결' } as never;
    mkdirSync(join(root, 'test-aside', 'server'), { recursive: true });
    const m = PluginManifest.read(
      makePlugin(root, 'test-aside', { ...manifest, server: 'server/plugin.ts' }, [
        'web/Box.tsx',
        'web/Side.tsx',
        'server/plugin.ts',
      ]),
    );
    assert.equal(m.menu?.aside, 'web/Side.tsx');
    assert.equal(m.setting('token')?.group, '연결');
    assert.equal(m.setting('mode')?.group, '', '없으면 빈 이름');
  });

  test('옆 칸 화면이 web/ 밖이거나 없으면, group이 글자 한 줄 40자가 아니면 막는다', () => {
    const root = mkdtempSync(join(tmpdir(), 'moida-plugins-'));
    for (const [name, aside, group] of [
      ['test-aside-out', '../x.tsx', '연결'],
      ['test-aside-gone', 'web/None.tsx', '연결'],
      ['test-group-long', 'web/Box.tsx', 'ㄱ'.repeat(41)],
      ['test-group-type', 'web/Box.tsx', 3],
      ['test-group-line', 'web/Box.tsx', 'a\nb'],
    ] as const) {
      const manifest = {
        ...sample(name),
        uses: ['menu'],
        menu: { group: '기능', name, icon: 'site', page: 'web/Box.tsx', aside },
        settings: { host: { label: '서버', type: 'text', group } },
      };
      assert.throws(
        () => PluginManifest.read(makePlugin(root, name, manifest, ['web/Box.tsx'])),
        (e: Error) => /옆 칸 화면 파일|group은 한 줄 40자/.test(e.message),
        name,
      );
    }
  });

  test('틀린 곳을 모두 모아 알린다', () => {
    const root = mkdtempSync(join(tmpdir(), 'moida-plugins-'));
    const bad = {
      name: 'Bad_Name',
      version: '1',
      moida: '>=9.0',
      settings: {
        pick: { label: '고르기', type: 'select' },
        key: { label: '키', type: 'secret', public: true },
      },
    };
    assert.throws(
      () => PluginManifest.read(makePlugin(root, 'bad', bad)),
      (e: Error) =>
        [
          'name',
          'version',
          'moida',
          'options가 없어요',
          '비밀 설정 "key"는 공개할 수 없어요',
        ].every((w) => e.message.includes(w)),
    );
  });
});

describe('SecretBox', () => {
  test('암호화한 값은 같은 키로만 풀린다', () => {
    const sealed = box.seal('ghp_token');
    assert.notEqual(sealed.ciphertext.toString('utf8'), 'ghp_token');
    assert.equal(box.open(sealed), 'ghp_token');
    const other = SecretBox.fromEnv({ MOIDA_SECRET_KEY: SecretBox.newKey() });
    assert.throws(() => other.open(sealed), /서버 키/);
    assert.throws(() => SecretBox.fromEnv({}).seal('x'), /서버 키\(MOIDA_SECRET_KEY\)가 없어/);
  });
});

describe('PluginService (DB)', () => {
  test('켜기·설정·끄기가 DB에 남고, 비밀값은 암호화돼 저장된다', async () => {
    const root = mkdtempSync(join(tmpdir(), 'moida-plugins-'));
    makePlugin(root, 'test-giscus', sample('test-giscus'), ['web/Box.tsx']);
    const registry = await PluginRegistry.boot(root, db.sql, box);
    const plugins = new PluginService(db, registry, box, new Credentials());

    await assert.rejects(plugins.enable(new VisitorActor(), 'test-giscus'), Forbidden);
    await plugins.enable(owner, 'test-giscus');
    await plugins.set(owner, 'test-giscus', 'repoId', 'R_1');
    await plugins.set(owner, 'test-giscus', 'token', 'ghp_secret');
    await assert.rejects(plugins.set(owner, 'test-giscus', 'mode', 'zzz'), RuleViolation);

    const [row] = await db.sql`
      SELECT value, secret_ciphertext FROM platform.plugin_settings WHERE plugin = 'test-giscus' AND key = 'token'`;
    assert.equal(row?.value, null);
    assert.equal(Buffer.from(row?.secret_ciphertext).includes(Buffer.from('ghp_secret')), false);

    const m = registry.manifest('test-giscus');
    const state = registry.state('test-giscus');
    assert.ok(m && state);
    assert.equal(state.isActiveFor(m), true);
    assert.deepEqual(Object.fromEntries(state.publicValues(m)), { repoId: 'R_1' });
    assert.equal(state.resolve(m, box).get('token'), 'ghp_secret');
    assert.equal(state.resolve(m, box).get('mode'), 'a', '비어 있으면 기본값');

    // 설정 버전 (0.29 콘솔 U3): 본 버전이 낡았으면 409, 버전 없이는 덮어쓴다
    const seen = state.settingsVersion;
    assert.ok(seen > 0);
    await plugins.configure(owner, 'test-giscus', new Map([['repoId', 'R_2']]), seen);
    assert.ok((registry.state('test-giscus')?.settingsVersion ?? 0) >= seen, '다시 읽은 버전');
    await assert.rejects(
      plugins.configure(owner, 'test-giscus', new Map([['repoId', 'R_3']]), seen - 1),
      StaleVersion,
    );
    await plugins.configure(owner, 'test-giscus', new Map([['repoId', 'R_4']]));

    await plugins.disable(owner, 'test-giscus');
    assert.equal(registry.state('test-giscus')?.isActiveFor(m), false);
  });

  test('새 버전이 확장 지점을 더 쓰면 다시 켤 때까지 동작하지 않는다', async () => {
    const root = mkdtempSync(join(tmpdir(), 'moida-plugins-'));
    const v1 = { name: 'test-grow', version: '0.1.0', moida: '>=0.1' };
    makePlugin(root, 'test-grow', v1);
    const first = await PluginRegistry.boot(root, db.sql, box);
    await new PluginService(db, first, box, new Credentials()).enable(owner, 'test-grow');

    mkdirSync(join(root, 'test-grow', 'server'), { recursive: true });
    writeFileSync(join(root, 'test-grow', 'server', 'plugin.ts'), 'export default class {}');
    makePlugin(root, 'test-grow', {
      ...v1,
      version: '0.2.0',
      server: 'server/plugin.ts',
      uses: ['job:grow'],
    });
    const upgraded = await PluginRegistry.boot(root, db.sql, box);
    const m = upgraded.manifest('test-grow');
    assert.ok(m);
    assert.deepEqual(m.needsGrant(new Set(upgraded.state('test-grow')?.grantedUses)), ['job:grow']);
    assert.equal(upgraded.state('test-grow')?.isActiveFor(m), false);
  });
});

describe('자격 빌리기 · 옮긴 설정 (플러그인 API 0.30, M1)', () => {
  test('credential:<종류>를 쓴 플러그인은 쓸 때마다 등록부에 묻고, 옛 설정은 넘겨받으면 지운다', async () => {
    const root = mkdtempSync(join(tmpdir(), 'moida-plugins-'));
    const dir = makePlugin(root, 'test-borrow', {
      name: 'test-borrow',
      version: '0.1.0',
      moida: '>=0.30',
      server: 'server/plugin.ts',
      uses: ['credential:github', 'action:peek'],
      moved: { token: 'credential:github' },
    });
    mkdirSync(join(dir, 'server'));
    writeFileSync(join(dir, 'server', 'plugin.ts'), 'throw new Error("소스를 읽었어요");');
    writeFileSync(
      join(dir, 'server', 'plugin.js'),
      `const { BasePlugin } = require(${JSON.stringify(join(__dirname, '../../../plugin-api'))});
       class Borrow extends BasePlugin {
         register(moida) {
           const github = moida.credential('github');
           moida.addAction('peek', { label: 'peek', run: async () => ({ ok: true, message: String(await github.token('s1')) }) });
         }
       }
       exports.default = Borrow;`,
    );
    const credentials = new Credentials();
    const adopted: string[] = [];
    const tokens = new Map<string, string>();
    credentials.register('github', {
      token: async (spaceId) => tokens.get(spaceId) ?? null,
      adopt: async (value) => {
        adopted.push(value);
        tokens.set('s1', value);
        return true;
      },
    });
    const registry = await PluginRegistry.boot(root, db.sql, box, credentials);
    const plugins = new PluginService(db, registry, box, credentials);
    await plugins.enable(owner, 'test-borrow');
    assert.equal(registry.problem('test-borrow'), null);
    assert.equal((await plugins.runAction(owner, 'test-borrow', 'peek')).message, 'null');

    // 옛 판이 넣어 둔 비밀값 (목록 파일에는 이제 없는 이름)
    const sealed = box.seal('ghp_old');
    await db.sql`
      INSERT INTO platform.plugin_settings (plugin, key, secret_ciphertext, secret_nonce, updated_by)
      VALUES ('test-borrow', 'token', ${sealed.ciphertext}, ${sealed.nonce}, 'test')`;
    assert.equal(await plugins.adoptMoved(owner), 1);
    assert.deepEqual(adopted, ['ghp_old']);
    const left = await db.sql`
      SELECT 1 FROM platform.plugin_settings WHERE plugin = 'test-borrow' AND key = 'token'`;
    assert.equal(left.length, 0, '넘긴 값은 지운다');
    assert.equal((await plugins.runAction(owner, 'test-borrow', 'peek')).message, 'ghp_old');
    assert.equal(await plugins.adoptMoved(owner), 0, '두 번 돌려도 같다');
  });

  test('moved는 uses에 있는 credential로만, 지금 설정과 같은 이름은 안 된다', () => {
    const root = mkdtempSync(join(tmpdir(), 'moida-plugins-'));
    const dir = makePlugin(root, 'test-moved', {
      name: 'test-moved',
      version: '0.1.0',
      moida: '>=0.30',
      server: 'server/plugin.ts',
      uses: ['credential:github'],
      settings: { apiUrl: { label: 'API', type: 'text' } },
      moved: { apiUrl: 'credential:github', token: 'credential:gitlab' },
    });
    mkdirSync(join(dir, 'server'));
    writeFileSync(join(dir, 'server', 'plugin.ts'), 'export default class {}');
    assert.throws(
      () => PluginManifest.read(dir),
      (e: Error) =>
        e.message.includes('moved의 "apiUrl"는 지금 설정에 없는') &&
        e.message.includes('moved의 "token"는 uses에 있는 credential:<종류>로만'),
    );
  });
});

describe('PluginRegistry: 운영 이미지', () => {
  test('컴파일한 .js가 .ts 옆에 있으면 .js를 불러 서버와 같은 BasePlugin으로 등록한다', async () => {
    const root = mkdtempSync(join(tmpdir(), 'moida-plugins-'));
    const dir = makePlugin(root, 'test-compiled', {
      name: 'test-compiled',
      version: '0.1.0',
      moida: '>=0.1',
      server: 'server/plugin.ts',
      uses: ['action:hello'],
    });
    mkdirSync(join(dir, 'server'));
    writeFileSync(join(dir, 'server', 'plugin.ts'), 'throw new Error("소스를 읽었어요");');
    writeFileSync(
      join(dir, 'server', 'plugin.js'),
      `const { BasePlugin } = require(${JSON.stringify(join(__dirname, '../../../plugin-api'))});
       class Compiled extends BasePlugin { register(moida) { moida.addAction('hello', {}); } }
       exports.default = Compiled;`,
    );
    const registry = await PluginRegistry.boot(root, db.sql, box);
    await new PluginService(db, registry, box, new Credentials()).enable(owner, 'test-compiled');
    assert.equal(registry.problem('test-compiled'), null);
    assert.ok(registry.action('test-compiled', 'hello'));
  });
});

describe('PluginRegistry: GET은 읽기만 (GET 정리 G2)', () => {
  test('GET 경로에 쓰기 동작을 걸면 켜지지 않고 까닭이 남는다, 읽기 동작이면 그대로 돈다', async () => {
    const root = mkdtempSync(join(tmpdir(), 'moida-plugins-'));
    const api = JSON.stringify(join(__dirname, '../../../plugin-api'));
    const write = (name: string, kind: 'Command' | 'Read') => {
      const dir = makePlugin(root, name, {
        name,
        version: '0.1.0',
        moida: '>=0.1',
        server: 'server/plugin.ts',
        api: { 'GET /poke': 'poke' },
        uses: ['api'],
      });
      mkdirSync(join(dir, 'server'));
      writeFileSync(join(dir, 'server', 'plugin.ts'), 'throw new Error("컴파일한 .js를 읽어요");');
      writeFileSync(
        join(dir, 'server', 'plugin.js'),
        `const { BasePlugin, ${kind}, Operation } = require(${api});
         class Poke extends ${kind} { name = 'poke'; allow = Operation.OWNER;
           input() { return {}; } async run() { return {}; } }
         class P extends BasePlugin { register(moida) { moida.addOperation(new Poke()); } }
         exports.default = P;`,
      );
    };
    write('test-get-write', 'Command');
    write('test-get-read', 'Read');
    const registry = await PluginRegistry.boot(root, db.sql, box);
    const service = new PluginService(db, registry, box, new Credentials());
    await service.enable(owner, 'test-get-write');
    await service.enable(owner, 'test-get-read');
    assert.match(registry.problem('test-get-write') ?? '', /GET \/poke에 쓰기 동작 "poke"/);
    assert.equal(registry.operationAt('test-get-write', 'GET', '/poke'), null);
    assert.equal(registry.problem('test-get-read'), null);
    assert.ok(registry.operationAt('test-get-read', 'GET', '/poke'));
  });
});

describe('PluginRegistry: 불러오기 실패', () => {
  test('서버 코드를 불러오지 못한 플러그인은 목록에 이유와 함께 동작 안 함으로, 방문자 목록 · 메뉴에서는 빠진다', async () => {
    const root = mkdtempSync(join(tmpdir(), 'moida-plugins-'));
    const dir = makePlugin(root, 'test-broken', {
      name: 'test-broken',
      version: '0.1.0',
      moida: '>=0.1',
      description: '깨진 서버 코드',
      server: 'server/plugin.ts',
      uses: ['action:hello'],
    });
    mkdirSync(join(dir, 'server'));
    // 짝이 맞지 않는 괄호 (2026-11-19 browser-tabs의 남은 `};`처럼)
    writeFileSync(join(dir, 'server', 'plugin.ts'), 'export default class X {\n};\n}\n');
    const registry = await PluginRegistry.boot(root, db.sql, box);
    await new PluginService(db, registry, box, new Credentials()).enable(owner, 'test-broken');

    const problem = registry.problem('test-broken');
    assert.ok(problem, '이유가 남는다');
    assert.doesNotMatch(problem, /Stack backtrace/, '이유는 짧게');
    const query = new PluginQuery(db, registry);
    const mine = (await query.list(owner)).toJSON().plugins as Record<string, unknown>[];
    const shown = mine.find((p) => p.name === 'test-broken');
    assert.deepEqual([shown?.enabled, shown?.active, shown?.problem], [true, false, problem]);
    const visitor = (await query.list(new VisitorActor())).toJSON().plugins as { name: string }[];
    assert.equal(
      visitor.some((p) => p.name === 'test-broken'),
      false,
      '방문자에게는 동작 중인 것만',
    );

    // 고치고 다시 읽으면 이유가 사라진다 (Node가 찾은 경로(.ts)는 기억되므로 같은 파일을 고친다)
    writeFileSync(
      join(dir, 'server', 'plugin.ts'),
      `import { BasePlugin } from ${JSON.stringify(join(__dirname, '../../../plugin-api'))};
       export default class Fixed extends BasePlugin { register(moida) { moida.addAction('hello', {}); } }`,
    );
    await registry.reload();
    assert.equal(registry.problem('test-broken'), null);
    const fixed = (await query.list(owner)).toJSON().plugins as Record<string, unknown>[];
    assert.deepEqual(
      [
        fixed.find((p) => p.name === 'test-broken')?.active,
        fixed.find((p) => p.name === 'test-broken')?.problem,
      ],
      [true, null],
    );
  });
});

describe('서버 키 교체 (DB)', () => {
  const oldKey = SecretBox.newKey();
  const newKey = SecretBox.newKey();
  const oldBox = SecretBox.fromEnv({ MOIDA_SECRET_KEY: oldKey });
  const rotating = SecretBox.fromEnv({ MOIDA_SECRET_KEY: newKey, MOIDA_SECRET_KEY_OLD: oldKey });
  const finished = SecretBox.fromEnv({ MOIDA_SECRET_KEY: newKey });

  /** 설정 하나의 저장된 모습 */
  async function storedSetting(plugin: string, key: string) {
    const [row] = await db.sql`
      SELECT value, secret_ciphertext, secret_nonce FROM platform.plugin_settings
      WHERE plugin = ${plugin} AND key = ${key}`;
    assert.ok(row, `${plugin}.${key}가 저장돼 있어야 해요`);
    return row;
  }

  const sealedOf = async (plugin: string) => {
    const row = await storedSetting(plugin, 'token');
    return new SealedSecret(row.secret_ciphertext, row.secret_nonce);
  };

  /** plugins 폴더 하나와, 그 폴더를 읽는 서비스 */
  async function serviceFor(root: string, withBox: SecretBox): Promise<PluginService> {
    const registry = await PluginRegistry.boot(root, db.sql, withBox);
    return new PluginService(db, registry, withBox, new Credentials());
  }

  // 교체는 DB의 모든 플러그인을 보므로, 앞선 테스트가 다른 키로 남긴 값을 비운다
  beforeEach(async () => {
    await db.sql`DELETE FROM platform.plugins`;
  });

  test('켜진·꺼진·폴더가 없어진 플러그인의 비밀값을 모두 바꾸고, 두 번 돌려도 그대로다', async () => {
    const root = mkdtempSync(join(tmpdir(), 'moida-plugins-'));
    for (const name of ['test-on', 'test-off', 'test-gone'])
      makePlugin(root, name, sample(name), ['web/Box.tsx']);
    const before = await serviceFor(root, oldBox);
    await before.enable(owner, 'test-on');
    await before.set(owner, 'test-on', 'repoId', 'R_1');
    await before.set(owner, 'test-on', 'token', 'ghp_on');
    await before.set(owner, 'test-off', 'token', 'ghp_off');
    await before.set(owner, 'test-gone', 'token', 'ghp_gone');
    const original = await sealedOf('test-on');

    const later = mkdtempSync(join(tmpdir(), 'moida-plugins-'));
    for (const name of ['test-on', 'test-off'])
      makePlugin(later, name, sample(name), ['web/Box.tsx']);
    const service = await serviceFor(later, rotating);

    assert.equal(await service.resealSecrets(owner), 3);
    const first = await sealedOf('test-on');
    assert.notDeepEqual(first.ciphertext, original.ciphertext);
    assert.equal((await storedSetting('test-on', 'repoId')).value, 'R_1', '일반 값은 그대로');
    assert.equal(finished.open(first), 'ghp_on');
    assert.equal(finished.open(await sealedOf('test-off')), 'ghp_off');
    assert.equal(finished.open(await sealedOf('test-gone')), 'ghp_gone');
    await assert.rejects(service.resealSecrets(new VisitorActor()), Forbidden);

    assert.equal(await service.resealSecrets(owner), 0, '두 번째는 할 일이 없다');
    assert.deepEqual((await sealedOf('test-on')).ciphertext, first.ciphertext);

    // 옛 키를 지운 뒤에도 켜진 플러그인이 값을 읽고, 다시 돌리면 확인이 된다
    const afterwards = await serviceFor(later, finished);
    assert.equal(await afterwards.resealSecrets(owner), 0);
  });

  test('풀리지 않는 값이 하나라도 있으면 아무것도 바꾸지 않고, 그 값을 다시 넣으면 이어서 된다', async () => {
    const root = mkdtempSync(join(tmpdir(), 'moida-plugins-'));
    for (const name of ['test-a', 'test-b']) makePlugin(root, name, sample(name), ['web/Box.tsx']);
    await (await serviceFor(root, oldBox)).set(owner, 'test-a', 'token', 'ghp_a');
    const stranger = SecretBox.fromEnv({ MOIDA_SECRET_KEY: SecretBox.newKey() });
    await (await serviceFor(root, stranger)).set(owner, 'test-b', 'token', 'ghp_lost');
    const original = await sealedOf('test-a');

    const service = await serviceFor(root, rotating);
    await assert.rejects(service.resealSecrets(owner), /플러그인 test-b의 token: .*풀 수 없어요/);
    assert.deepEqual((await sealedOf('test-a')).ciphertext, original.ciphertext, '되돌렸다');
    assert.equal(oldBox.open(await sealedOf('test-a')), 'ghp_a');

    await service.set(owner, 'test-b', 'token', 'ghp_new');
    assert.equal(await service.resealSecrets(owner), 1);
    assert.equal(finished.open(await sealedOf('test-a')), 'ghp_a');
    assert.equal(finished.open(await sealedOf('test-b')), 'ghp_new');
  });

  test('다른 곳에서 값을 바꾸는 동안 돌리면 끝나기를 기다려, 새 값을 옛 값으로 덮지 않는다', async () => {
    const root = mkdtempSync(join(tmpdir(), 'moida-plugins-'));
    const dir = makePlugin(root, 'test-race', sample('test-race'), ['web/Box.tsx']);
    await (await serviceFor(root, oldBox)).set(owner, 'test-race', 'token', 'ghp_before');
    const service = await serviceFor(root, rotating);
    const token = PluginManifest.read(dir).setting('token');
    assert.ok(token);

    // 값을 바꾸는 트랜잭션 안에서 교체를 시작한다. 잠금이 없으면 교체가 바뀌기 전의 값을 읽어 커밋 뒤에 덮어쓴다
    const [rotation] = await db.transaction(async (tx) => {
      const plugins = new PluginRepository(tx);
      const state = await plugins.lock('test-race');
      assert.ok(state);
      const started = service.resealSecrets(owner);
      await new Promise((done) => setTimeout(done, 100));
      state.set(token, 'ghp_after', rotating);
      await plugins.save(state, 'owner:u');
      return [started];
    });

    assert.equal(await rotation, 0, '새 값은 이미 지금 키로 잠겨 있다');
    assert.equal(finished.open(await sealedOf('test-race')), 'ghp_after');
  });

  test('서버가 뜨면 플러그인 설정이 SecretRotation에 등록돼 있다', async () => {
    const api = await ApiClient.start();
    try {
      const counts = await api.service(SecretRotation).run(owner);
      assert.equal(counts.get('플러그인 설정'), 0);
    } finally {
      await api.close();
    }
  });
});
