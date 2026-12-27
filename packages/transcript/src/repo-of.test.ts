import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { RepoOf } from './repo-of';

test('주소: 로그인 정보와 .git은 버리고 host/주인/이름으로', () => {
  for (const url of [
    'https://github.com/Acme/App.git',
    'https://user:ghp_secret@github.com/acme/app',
    'git@github.com:acme/app.git',
    'ssh://git@github.com:22/acme/app.git/',
  ])
    assert.equal(RepoOf.address(url), 'github.com/acme/app', url);
  assert.equal(RepoOf.address('git@gitlab.example.com:g/Sub/app'), 'gitlab.example.com/g/Sub/app');
  for (const url of [
    '/srv/git/app.git',
    '../app',
    'C:\\git\\app',
    'file:///srv/app',
    'https://x',
    '',
  ])
    assert.equal(RepoOf.address(url), null, url);
});

test('폴더: 위로 올라가며 찾고, 작업 트리는 본 저장소의 것', () => {
  const root = mkdtempSync(join(tmpdir(), 'repo-of-'));
  const main = join(root, 'main');
  mkdirSync(join(main, '.git/worktrees/w'), { recursive: true });
  mkdirSync(join(main, 'src/deep'), { recursive: true });
  writeFileSync(
    join(main, '.git/config'),
    '[remote "fork"]\n\turl = git@github.com:me/app.git\n[remote "origin"]\n\turl = git@github.com:acme/app.git\n',
  );
  writeFileSync(join(main, '.git/worktrees/w/commondir'), '../..\n');
  mkdirSync(join(root, 'tree'));
  writeFileSync(join(root, 'tree/.git'), `gitdir: ${join(main, '.git/worktrees/w')}\n`);
  assert.equal(RepoOf.folder(join(main, 'src/deep')), 'github.com/acme/app');
  assert.equal(RepoOf.folder(join(root, 'tree')), 'github.com/acme/app');
  assert.equal(RepoOf.folder(join(root, 'gone/away')), null);
  assert.equal(RepoOf.folder(null), null);
});
