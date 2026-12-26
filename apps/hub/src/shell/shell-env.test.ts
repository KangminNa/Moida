import assert from 'node:assert/strict';
import { test } from 'node:test';
import { quietEnv } from './shell-env';

// 묻지 않고 돌리는 명령의 환경 변수: 토큰 · 키는 빼고, 도구의 로그인은 그 도구에만

const withheld = (env: Record<string, string>, argv = ['npm', 'test']) =>
  quietEnv(argv, env).withheld;

test('이름이 비밀값이면 뺀다', () => {
  const names = [
    'NPM_TOKEN',
    'GH_TOKEN',
    'AWS_SECRET_ACCESS_KEY',
    'AWS_ACCESS_KEY_ID',
    'OPENAI_API_KEY',
    'STRIPE_KEY',
    'DB_PASSWORD',
    'PGPASSWORD',
    'GITLAB_PAT',
    'SESSION_COOKIE',
    'GOOGLE_APPLICATION_CREDENTIALS',
    'npm_config_//registry.example.com/:_authToken',
    'AUTHORIZATION',
    'SSH_AUTH_SOCK',
  ];
  const { env, withheld: gone } = quietEnv(
    ['npm', 'test'],
    Object.fromEntries(names.map((n) => [n, 'v'])),
  );
  assert.deepEqual(env, {});
  assert.deepEqual(gone, [...names].sort());
});

test('일에 드는 것은 남긴다', () => {
  const env = {
    PATH: '/usr/bin:/nix/store/0c3r9zq8wq1x4b6l3v5n7m9k2j4h6g8f-node/bin',
    HOME: '/home/u',
    PWD: '/w',
    XAUTHORITY: '/run/x',
    LANG: 'ko_KR.UTF-8',
    GIT_AUTHOR_NAME: 'u',
    TOKENIZERS_PARALLELISM: 'false',
    KEYBOARD_LAYOUT: 'ko',
    HTTPS_PROXY: 'http://u:p@proxy.example.com:8080',
    NODE_EXTRA_CA_CERTS: '/ca.pem',
    DATABASE_URL: 'postgres://u:p@localhost:5432/app',
    REDIS_URL: 'redis://:p@127.0.0.1/0',
  };
  assert.deepEqual(withheld(env), []);
  assert.deepEqual(quietEnv(['npm', 'test'], env).env, env);
});

test('값이 비밀값이면 이름과 상관없이 뺀다', () => {
  assert.deepEqual(withheld({ DATABASE_URL: 'postgres://u:p@db.example.com/app' }), [
    'DATABASE_URL',
  ]);
  assert.deepEqual(withheld({ REMOTE: 'https://localhost:1234@evil.example.com/' }), ['REMOTE']);
  assert.deepEqual(withheld({ REMOTE: 'https://localhost:p@evil.example.com/' }), ['REMOTE']);
  assert.deepEqual(withheld({ NOTE: `ghp_${'aB3dE6gH9k'.repeat(3)}xY1zW2` }), ['NOTE']);
});

test('환경 변수로 준 git 설정은 짝을 맞춰 남기고, 로그인이 든 것만 뺀다', () => {
  const { env, withheld: gone } = quietEnv(['git', 'status'], {
    GIT_CONFIG_COUNT: '3',
    GIT_CONFIG_KEY_0: 'http.https://example.com/.extraheader',
    GIT_CONFIG_VALUE_0: 'Authorization: Basic v',
    GIT_CONFIG_KEY_1: 'safe.directory',
    GIT_CONFIG_VALUE_1: '*',
    GIT_CONFIG_KEY_2: 'url.https://u:p@example.com/.insteadOf',
    GIT_CONFIG_VALUE_2: 'https://example.com/',
  });
  assert.deepEqual(env, {
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'safe.directory',
    GIT_CONFIG_VALUE_0: '*',
  });
  assert.deepEqual(gone, ['GIT_CONFIG_VALUE']);
});

test('gh와 받아 오는 git에는 그 도구의 로그인만 남긴다', () => {
  const env = { GH_TOKEN: 'v', SSH_AUTH_SOCK: '/s', NPM_TOKEN: 'v' };
  const left = (...argv: string[]) => quietEnv(argv, env);
  assert.deepEqual(left('gh', 'pr', 'list').env, { GH_TOKEN: 'v' });
  const fetched = left('git', 'fetch', 'origin').env;
  assert.deepEqual(
    [fetched.GH_TOKEN, fetched.SSH_AUTH_SOCK, fetched.NPM_TOKEN],
    ['v', '/s', undefined],
  );
  assert.equal(fetched.GIT_CONFIG_KEY_0, 'core.hooksPath', '받아 올 때 도는 훅에 넘어가지 않게');
  // 저장소의 훅이 도는 git, 폴더 안의 같은 이름 프로그램
  for (const argv of [
    ['git', 'commit'],
    ['git', 'pull'],
    ['git', '-c', 'x=y', 'fetch'],
    ['./gh', 'pr', 'list'],
    ['./git', 'fetch'],
  ])
    assert.deepEqual(quietEnv(argv, env).env, {}, argv.join(' '));
});
