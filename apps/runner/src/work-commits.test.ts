import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { WorkCommits } from './work-commits';

// 이 실행이 작업 폴더에서 한 일의 처음과 끝 커밋 (docs/허브.md 5w장)

const root = mkdtempSync(join(tmpdir(), 'moida-commits-'));
after(() => rmSync(root, { recursive: true, force: true }));

const git = (dir: string, ...args: string[]): string =>
  execFileSync(
    'git',
    ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args],
    { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
  ).trim();

describe('WorkCommits', () => {
  test('시작할 때의 커밋과 AI가 끝났을 때의 커밋. 다시 띄우면 마지막 것', async () => {
    const dir = join(root, '내 앱');
    mkdirSync(join(dir, 'src'), { recursive: true });
    git(dir, 'init', '-q', '-b', 'main');
    const commits = new WorkCommits(join(dir, 'src'));
    assert.equal(await commits.head(), null, '커밋이 없는 저장소');
    git(dir, 'commit', '-qm', '처음', '--allow-empty');
    const first = git(dir, 'rev-parse', 'HEAD');
    assert.deepEqual([await commits.head(), commits.last], [first, null], '아래 폴더여도');
    git(dir, 'commit', '-qm', '고침', '--allow-empty');
    await commits.end();
    assert.equal(commits.last, git(dir, 'rev-parse', 'HEAD'));
    git(dir, 'commit', '-qm', '또 고침', '--allow-empty');
    await commits.end();
    assert.equal(commits.last, git(dir, 'rev-parse', 'HEAD'));
    assert.notEqual(commits.last, first);
  });

  test('작업 폴더가 없거나 git 저장소가 아니면 null. 남은 GIT_DIR은 보지 않는다', async () => {
    const own = join(root, 'own');
    mkdirSync(own);
    git(own, 'init', '-q', '-b', 'main');
    git(own, 'commit', '-qm', '처음', '--allow-empty');
    const plain = join(root, 'plain');
    mkdirSync(plain);
    writeFileSync(join(plain, 'a.txt'), 'a');
    process.env.GIT_DIR = join(own, '.git');
    try {
      assert.equal(await new WorkCommits(plain).head(), null);
      assert.equal(await new WorkCommits(null).head(), null);
      assert.equal(await new WorkCommits(join(root, '없음')).head(), null);
    } finally {
      process.env.GIT_DIR = undefined;
      delete process.env.GIT_DIR;
    }
  });
});
