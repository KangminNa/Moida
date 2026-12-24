import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { FilePaths } from '../files/file-paths';
import { HandError, type VerbContext } from '../hands';
import { type Mode, Permits, type ScriptScope } from '../permits';
import { RunnerCli } from '../runner-cli';
import { ShellHand } from './shell-hand';
import { ShellView } from './shell-view';

// 셸의 보기: 읽기 권한으로 되는 명령과 옵션, 읽기 권한뿐일 때 저장소 · 사람의 설정이 다른 프로그램을 부르지 못하는가

const reads = (line: string): boolean => ShellView.of(line.split(' ')) !== null;

const root = realpathSync(mkdtempSync(join(tmpdir(), 'hub-view-')));
after(() => rmSync(root, { recursive: true, force: true }));

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });

/** 저장소 하나와 그 폴더에만 권한이 있는 셸 손 */
function setup(mode: Mode = 'read') {
  const base = mkdtempSync(join(root, 'pc-'));
  const repo = join(base, 'repo');
  mkdirSync(join(repo, 'src'), { recursive: true });
  writeFileSync(join(repo, 'src/a.txt'), 'needle 하나\n');
  writeFileSync(join(repo, '.env'), 'KEY=needle\n');
  mkdirSync(join(base, 'outside'));
  writeFileSync(join(base, 'outside/b.txt'), 'needle 밖\n');
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'add', '-f', '.');
  git(repo, 'commit', '-qm', '처음');
  const grant = { id: '0193e000-0000-7000-8000-0000000000e2', hand: 'shell' as const };
  const permits = new Permits(false, [{ ...grant, target: repo, mode, localOff: false }]);
  const scope: ScriptScope = { hands: ['shell'], folders: [repo] };
  const ctx: VerbContext = {
    scriptId: 'script-test',
    signal: new AbortController().signal,
    site: () => true,
    allows: (t, m = 'read', hand = 'shell') => permits.deny(scope, hand, t, m) === null,
    ask: async () => false,
  };
  const hand = new ShellHand(new FilePaths(base));
  const run = async (argv: string[], cwd = repo): Promise<string> => {
    try {
      const done = (await hand.verbs.run?.run({ argv, cwd }, ctx)) as { out: string };
      return done.out;
    } catch (error) {
      if (error instanceof HandError) return error.code;
      throw error;
    }
  };
  return { base, repo, run };
}

test('읽기로 보는 git: 적어 둔 명령과 옵션만', () => {
  for (const line of [
    'git status -sb',
    'git status --porcelain=v2 --branch',
    'git diff --stat HEAD~1 -- src/a.ts',
    'git diff --cached --name-only',
    'git log --oneline -5 --author=me --since=2.weeks',
    'git log -p -n 3 --format=%h%x09%s main..HEAD',
    'git show --stat HEAD',
    'git show HEAD:src/a.ts',
    'git branch',
    'git branch -a --sort=-committerdate',
    'git branch --list feature/*',
    'git branch --contains HEAD',
    'git rev-parse --abbrev-ref HEAD',
    'git ls-files -z --others --exclude-standard',
  ])
    assert.equal(reads(line), true, line);
  for (const line of [
    // 다른 프로그램을 부른다
    'git diff --ext-diff',
    'git log -p --textconv',
    'git log --show-signature',
    'git log --format=%G?',
    'git log --format=%+G?',
    'git log --pretty=format:%-GK',
    // 비밀 파일을 뺄 수 없다
    'git log --follow -- src/a.ts',
    // 값이 없다
    'git log -S',
    'git log --grep',
    'git show --pretty=format:%GK',
    'git -c core.pager=x status',
    'git --exec-path=/tmp status',
    'git show --help',
    // 파일을 쓴다 · 브랜치를 만들고 지운다
    'git diff --output=/tmp/x',
    'git log -- --output=/tmp/x',
    'git branch new',
    'git branch -a new',
    'git branch -D old',
    'git branch -m a b',
    'git branch --edit-description',
    'git status --porcelain --untracked-cache=x',
    // 다른 폴더를 읽는다
    'git -C / status',
    'git --git-dir=/tmp/x log',
    'git diff --no-index a b',
    'git diff -O/tmp/order',
    'git ls-files -X /tmp/x',
    // 적지 않은 명령
    'git grep needle',
    'git config --list',
    'git fetch',
    'git',
    '/usr/bin/git status',
    './git status',
  ])
    assert.equal(reads(line), false, line);
});

test('읽기로 보는 rg · which: 값을 받는 옵션이 다음 말을 삼켜도 경로로 읽히지 않는다', () => {
  for (const line of [
    'rg needle',
    'rg -n -A 3 needle src',
    'rg -nA3 needle',
    'rg -e one -e two src',
    'rg --files -g *.ts',
    'rg -tjs --max-count 5 needle',
    'which node',
    'which -a node git',
    'node --version',
  ])
    assert.equal(reads(line), true, line);
  for (const line of [
    'rg --pre /tmp/x needle',
    'rg --pre=/tmp/x needle',
    'rg --hostname-bin=/tmp/x needle',
    'rg -z needle',
    'rg -nz needle',
    'rg --search-zip needle',
    'rg -f /tmp/list',
    'rg -nf/tmp/list',
    'rg -L needle',
    'rg --follow needle',
    'rg --ignore-file /tmp/x needle',
    'rg needle -A',
    'which ../x',
    'where /R C:\\ x',
    'node -e 1 --version',
    './tool --version',
  ])
    assert.equal(reads(line), false, line);
  const view = ShellView.of(['rg', '-nA', '3', 'needle', '/etc']);
  assert.deepEqual(view?.args.slice(0, 2), ['-n', '--after-context=3']);
  assert.deepEqual(view?.args.slice(-3), ['--', 'needle', '/etc']);
  assert.deepEqual(view?.paths, ['/etc']);
  assert.deepEqual(ShellView.of(['rg', '-e', 'x', '/etc'])?.paths, ['/etc']);
});

test('읽기 권한뿐이면 저장소의 설정이 다른 프로그램을 부르지 못한다. 쓰기 권한이면 적힌 그대로', async () => {
  const probe = (base: string) => {
    const mark = join(base, 'ran');
    const program = join(base, 'program.sh');
    writeFileSync(program, `#!/bin/sh\necho run >> '${mark}'\n[ -f "$1" ] && cat "$1"\nexit 0\n`);
    chmodSync(program, 0o755);
    return { mark, program };
  };
  const plant = (repo: string, program: string) => {
    for (const [name, value] of [
      ['core.fsmonitor', program],
      ['diff.external', program],
      ['diff.own.textconv', program],
      ['gpg.program', program],
      ['log.showSignature', 'true'],
      ['core.pager', program],
      ['pager.log', 'true'],
    ] as const)
      git(repo, 'config', name, value);
    writeFileSync(join(repo, '.gitattributes'), '*.txt diff=own\n');
    writeFileSync(join(repo, 'src/a.txt'), 'needle 둘\n');
  };
  const look = setup('read');
  const own = probe(look.base);
  plant(look.repo, own.program);
  assert.match(await look.run(['git', 'status', '--porcelain']), /src\/a\.txt/);
  assert.match(await look.run(['git', 'diff']), /\+needle 둘/);
  assert.match(await look.run(['git', 'log', '-p', '--format=%s']), /처음[\s\S]*\+needle 하나/);
  assert.match(await look.run(['git', 'show', '--stat', 'HEAD']), /src\/a\.txt/);
  assert.equal(existsSync(own.mark), false);
  const write = setup('write');
  const theirs = probe(write.base);
  plant(write.repo, theirs.program);
  await write.run(['git', 'diff']);
  assert.equal(existsSync(theirs.mark), true, '이 시험이 정말로 부르는 설정인지');
});

test('읽기 권한뿐이면 없는 파일을 원격에서 받으려고 저장소가 적은 ssh를 부르지 않는다', async () => {
  const { base, repo, run } = setup('read');
  const mark = join(base, 'ssh-ran');
  const ssh = join(base, 'ssh.sh');
  writeFileSync(ssh, `#!/bin/sh\ntouch '${mark}'\nexit 1\n`);
  chmodSync(ssh, 0o755);
  const id = git(repo, 'rev-parse', 'HEAD:src/a.txt').trim();
  for (const [name, value] of [
    ['core.repositoryformatversion', '1'],
    ['extensions.partialClone', 'origin'],
    ['remote.origin.url', 'ssh://h/x'],
    ['remote.origin.promisor', 'true'],
    ['core.sshCommand', ssh],
  ] as const)
    git(repo, 'config', name, value);
  rmSync(join(repo, '.git/objects', id.slice(0, 2), id.slice(2)), { force: true });
  await run(['git', 'show', 'HEAD:src/a.txt']);
  await run(['git', 'show', id]);
  assert.equal(existsSync(mark), false);
});

test('읽기 권한뿐이면 경로는 권한 안만, 비밀 파일은 보지 않는다', async () => {
  const { base, repo, run } = setup('read');
  symlinkSync(join(base, 'outside'), join(repo, 'link'));
  for (const argv of [
    ['git', 'diff', 'src/a.txt', '../outside/b.txt'],
    ['git', 'diff', 'src/a.txt', join(base, 'outside/b.txt')],
    ['git', 'log', '--', 'link/b.txt'],
  ])
    assert.equal(await run(argv), 'out_of_scope', argv.join(' '));
  for (const argv of [
    ['git', 'show', 'HEAD:.env'],
    ['git', 'diff', 'HEAD', '--', '.env'],
    ['git', 'log', '-p', '--', '*.pem'],
  ])
    assert.equal(await run(argv), 'secure', argv.join(' '));
  // 저장소의 안쪽 폴더에만 권한이 있으면 git은 저장소 전체를 보여 주므로 하지 않는다
  const outer = join(base, 'outer');
  mkdirSync(outer);
  git(outer, 'init', '-q');
  git(outer, 'clone', '-q', repo, 'x');
  rmSync(join(repo, '.git'), { recursive: true });
  git(base, 'init', '-q');
  assert.equal(await run(['git', 'log']), 'out_of_scope');
});

test('읽기 권한뿐이면 커밋 · 고친 내용에서 비밀 파일이 빠진다. 커밋 목록은 그대로', async () => {
  const { repo, run } = setup('read');
  mkdirSync(join(repo, 'src/.ssh'));
  writeFileSync(join(repo, 'src/.ssh/known'), 'KEY=deep\n');
  writeFileSync(join(repo, '.env'), 'KEY=second\n');
  git(repo, 'add', '-f', '.');
  git(repo, 'commit', '-qm', '비밀만');
  writeFileSync(join(repo, 'src/a.txt'), 'needle 둘\n');
  writeFileSync(join(repo, '.env'), 'KEY=third\n');
  for (const cwd of [repo, join(repo, 'src')]) {
    assert.match(await run(['git', 'diff'], cwd), /\+needle 둘/);
    for (const argv of [
      ['git', 'diff'],
      ['git', 'diff', '--', '*'],
      ['git', 'diff', 'HEAD~1:src', 'HEAD:src'],
      ['git', 'log', '-p'],
      ['git', 'show', 'HEAD'],
    ])
      assert.doesNotMatch(await run(argv, cwd), /KEY/, argv.join(' '));
  }
  assert.match(await run(['git', 'log', '--format=%s']), /비밀만\n처음/);
  assert.match(await run(['git', 'show', '--format=%s', 'HEAD']), /비밀만/);
  assert.doesNotMatch(await run(['git', 'log', '--format=%s', '--', 'src/a.txt']), /비밀만/);
  assert.match(await run(['git', 'show', 'HEAD:src/a.txt']), /하나/);
  assert.match(await run(['git', 'diff', 'HEAD:src/a.txt', 'src/a.txt']), /\+needle 둘/);
  const blob = git(repo, 'rev-parse', 'HEAD:.env').trim();
  const tree = git(repo, 'rev-parse', 'HEAD:src/.ssh').trim();
  const empty = git(repo, 'rev-parse', 'HEAD~1:src').trim();
  for (const argv of [
    ['git', 'show', blob],
    ['git', 'show', blob.slice(0, 8)],
    ['git', 'diff', `${git(repo, 'rev-parse', 'HEAD~1:.env').trim()}..${blob}`],
    ['git', 'diff', empty, tree],
    ['git', 'diff', 'HEAD~1:.env..HEAD:src/a.txt'],
  ])
    assert.equal(await run(argv), 'secure', argv.join(' '));
});

test('읽기 권한뿐이면 저장소 밖의 파일을 견주지 않는다', async () => {
  const { base, repo } = setup('read');
  const permits = new Permits(false, [
    { id: 'g', hand: 'shell', target: base, mode: 'read', localOff: false },
  ]);
  const ctx = {
    allows: (t: string, m: Mode = 'read') =>
      permits.deny({ hands: ['shell'], folders: [base] }, 'shell', t, m) === null,
    signal: new AbortController().signal,
  } as never;
  const hand = new ShellHand(new FilePaths(base));
  const diff = (cwd: string, ...words: string[]) =>
    Promise.resolve(hand.verbs.run?.run({ argv: ['git', 'diff', ...words], cwd }, ctx)).then(
      () => 'ok',
      (e: HandError) => e.code,
    );
  assert.equal(await diff(base, 'repo', 'outside'), 'out_of_scope');
  assert.equal(await diff(repo, 'src', '../outside'), 'out_of_scope');
  assert.equal(await diff(repo, 'src'), 'ok');
});

test('값을 따로 받는 옵션은 붙여서 적는다. 값이 경로처럼 생겨도 찾는다', async () => {
  const args = (line: string) => ShellView.of(line.split(' '))?.args.join(' ');
  assert.equal(args('git log -S /api/x -n 2 --since 2.weeks'), 'log -S/api/x -n2 --since=2.weeks');
  assert.equal(args('git diff -G x -- a'), 'diff -Gx -- a');
  const { run } = setup('read');
  assert.match(await run(['git', 'log', '--format=%s', '-S', '하나', '--author', 't <t@']), /처음/);
  assert.equal(await run(['git', 'log', '--grep', '/api/users']), '');
});

test('rg: 권한 밖 · 비밀 파일을 찾지 않고 사람의 rg 설정을 따르지 않는다', {
  skip: RunnerCli.find('rg') === null && 'rg가 없어요',
}, async (t) => {
  const { base, repo, run } = setup('read');
  symlinkSync(join(base, 'outside'), join(repo, 'link'));
  const config = join(base, 'rgrc');
  writeFileSync(config, '--follow\n--hidden\n');
  const before = process.env.RIPGREP_CONFIG_PATH;
  process.env.RIPGREP_CONFIG_PATH = config;
  t.after(() => {
    if (before === undefined) delete process.env.RIPGREP_CONFIG_PATH;
    else process.env.RIPGREP_CONFIG_PATH = before;
  });
  for (const argv of [
    ['rg', 'needle'],
    ['rg', '--hidden', '--no-ignore', 'needle', '.'],
  ]) {
    const out = await run(argv);
    assert.match(out, /하나/);
    assert.doesNotMatch(out, /KEY|밖/, argv.join(' '));
  }
  assert.equal(await run(['rg', 'needle', '.env']), 'secure');
  const google = join(repo, 'Google');
  mkdirSync(join(google, 'Chrome'), { recursive: true });
  writeFileSync(join(google, 'Chrome/x.txt'), 'needle 프로필\n');
  writeFileSync(join(google, 'a.txt'), 'needle 옆\n');
  const beside = await run(['rg', '--no-ignore', 'needle'], google);
  assert.match(beside, /옆/);
  assert.doesNotMatch(beside, /프로필/);
  assert.equal(await run(['rg', 'needle', '../outside']), 'out_of_scope');
  assert.equal(await run(['rg', '--files', 'link']), 'out_of_scope');
});
