import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ghAsset } from './gh-install';
import { folderOk, githubRepo, readAddress } from './repo-address';
import { cloneTrouble } from './repo-clone';

test('붙여 넣은 주소에서 받을 주소와 폴더 이름을 읽는다', () => {
  const read = (text: string) => {
    const got = readAddress(text);
    return 'error' in got ? got.error : [got.url, got.folder, got.github];
  };
  const web = ['https://github.com/me/shop-web.git', 'shop-web', 'me/shop-web'];
  assert.deepEqual(read('me/shop-web'), web);
  assert.deepEqual(read(' https://github.com/me/shop-web/tree/main/src?tab=readme '), web);
  assert.deepEqual(read('git@github.com:me/shop-web.git'), [
    'git@github.com:me/shop-web.git',
    'shop-web',
    'me/shop-web',
  ]);
  assert.deepEqual(read('https://gitlab.com/team/sub/api.git'), [
    'https://gitlab.com/team/sub/api.git',
    'api',
    null,
  ]);
  assert.deepEqual(read('ssh://git@git.example.com:2222/team/api'), [
    'ssh://git@git.example.com:2222/team/api',
    'api',
    null,
  ]);
  // 이름 자리의 토큰은 빼고 받는다
  assert.deepEqual(read('https://sometoken@gitlab.com/team/api'), [
    'https://gitlab.com/team/api',
    'api',
    null,
  ]);
});

test('명령을 돌릴 수 있는 통로 · 비밀번호가 든 주소 · 폴더가 될 수 없는 이름은 받지 않는다', () => {
  for (const bad of [
    '',
    'ext::sh -c id',
    '--upload-pack=x',
    'file:///etc',
    '/etc/passwd',
    'http://gitlab.com/a/b',
    'https://me:pw@gitlab.com/a/b',
    'https://gitlab.com/',
    'https://gitlab.com/a/..%2f..%2fx',
    'https://gitlab.com/a/con',
    'git@-oProxyCommand=x:a/b',
    'https://github.com/me',
    'a/..',
    '../b',
  ])
    assert.ok('error' in readAddress(bad), bad);
  assert.equal(githubRepo('a/b/c'), null);
  // 점으로 시작하는 저장소는 점을 뺀 폴더에
  assert.equal(githubRepo('me/.github')?.folder, 'github');
  for (const name of ['a/b', '..', '-x', 'a.', 'NUL', '']) assert.ok(!folderOk(name), name);
});

test('git이 못 받은 까닭을 알아들을 말로', () => {
  assert.match(cloneTrouble('remote: Repository not found.'), /볼 권한이 없어요/);
  assert.match(cloneTrouble('fatal: could not read Username for x: terminal'), /로그인/);
  assert.match(cloneTrouble('fatal: unable to access x: Could not resolve host'), /인터넷/);
  assert.match(cloneTrouble('remote: The org has enabled or enforced SAML SSO.'), /SSO/);
});

test('운영체제마다 받을 파일이 있고, 모르는 조합이면 없다', () => {
  assert.equal(ghAsset('darwin', 'arm64'), 'macOS_arm64.zip');
  assert.equal(ghAsset('win32', 'x64'), 'windows_amd64.zip');
  assert.equal(ghAsset('linux', 'ia32'), null);
});
