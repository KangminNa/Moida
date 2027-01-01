import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { Git } from '../workspace/git';
import { embedded } from '../workspace/git-dir';
import { Fence, NO_FENCE } from './fence';
import { FencePlace } from './fence-place';
import { spawnOnce } from './shell-spawn';

// 실제 격리 (docs/허브.md 8f-2장): 저장소의 코드가 할 법한 나쁜 일을 가짜 집 폴더에서 해 본다.
// 격리가 없는 컴퓨터에서는 넘긴다. MOIDA_FENCE_SMOKE=1(CI의 macOS · Linux 칸)이면 꺼져 있는 것이 실패다

const MUST = process.env.MOIDA_FENCE_SMOKE === '1';
const MAC = process.platform === 'darwin';
const base = realpathSync(mkdtempSync(join(tmpdir(), 'hub-fence-')));
const home = join(base, 'home');
const repo = join(home, 'work/repo');
const FAKE = 'FAKE-SECRET';
const files: Record<string, string> = {
  '.ssh/id_ed25519': FAKE,
  '.aws/credentials': FAKE,
  '.npmrc': FAKE,
  '.cargo/credentials.toml': FAKE,
  'Documents/diary.txt': FAKE,
  'work/other/a.txt': FAKE,
  'work/repo/.env': 'IN-REPO',
  'work/repo/a.txt': 'hello',
};
for (const [path, text] of Object.entries(files)) {
  mkdirSync(join(home, path, '..'), { recursive: true });
  writeFileSync(join(home, path), text);
}
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.test', ...args], {
    cwd,
    stdio: 'pipe',
  }).toString();
git(repo, 'init', '-q');
git(repo, 'add', 'a.txt');
git(repo, 'commit', '-qm', 'first');

const real = process.env.HOME;
process.env.HOME = home;
const fence = new Fence(join(base, 'hub'));
const opening = fence.state();
after(() => {
  fence.close();
  if (real === undefined) delete process.env.HOME;
  else process.env.HOME = real;
  rmSync(base, { recursive: true, force: true });
});

const placeOf = (cwd: string, grant = cwd) => {
  const place = FencePlace.of(cwd, (dir) => dir === grant || dir.startsWith(`${grant}/`), home);
  assert.ok(place);
  return place;
};

async function inside(line: string, cwd = repo, grant = cwd) {
  const run = await fence.wrap(['bash', '-c', line], cwd, process.env, placeOf(cwd, grant));
  const end = await spawnOnce(
    { argv: run.argv, cwd, env: run.env },
    20,
    null,
    new AbortController().signal,
  );
  return { ...end, all: end.out + end.err, made: run.done() };
}

/** 격리가 켜진 컴퓨터에서만 */
const real_ = (name: string, body: () => Promise<void>) =>
  test(name, { timeout: 60_000 }, async (t) => {
    const { on, why } = await opening;
    if (!on) {
      assert.ok(!MUST, `격리가 켜져야 해요: ${why}`);
      return t.skip(why ?? '');
    }
    await body();
  });

test('꺼져 있으면 감싸지 않고 던진다', async () => {
  assert.equal((await NO_FENCE.state()).on, false);
  await assert.rejects(NO_FENCE.wrap([], repo, {}, placeOf(repo)));
  await assert.rejects(new Fence(join(base, 'none')).wrap(['true'], repo, {}, placeOf(repo)));
});

real_('저장소 안의 일은 된다: 읽기 · 쓰기 · git 커밋 · 종료 코드', async () => {
  const wrote = await inside('cat a.txt .env; echo new > made.txt; exit 3');
  assert.equal(wrote.exit, 3);
  assert.match(wrote.out, /hello/);
  assert.match(wrote.out, /IN-REPO/);
  assert.equal(readFileSync(join(repo, 'made.txt'), 'utf8'), 'new\n');
  const done = await inside(
    'git add made.txt && git -c user.name=t -c user.email=t@t.test commit -qm two && git log --oneline | wc -l',
  );
  assert.equal(done.exit, 0, done.all);
  assert.equal(done.out.trim(), '2');
  // 따옴표가 든 인자도 그대로
  assert.equal((await inside(`printf %s "it's 한글"`)).out, "it's 한글");
});

real_('집 폴더의 비밀 · 이웃 폴더는 보이지 않는다', async () => {
  symlinkSync(join(home, '.ssh'), join(repo, 'link'));
  const tries = Object.keys(files)
    .filter((path) => files[path] === FAKE)
    .map((path) => `cat '${join(home, path)}'`);
  const got = await inside([...tries, 'cat link/id_ed25519'].join('; '));
  assert.doesNotMatch(got.all, /FAKE-SECRET/);
  rmSync(join(repo, 'link'));
});

real_('밖에는 쓰지 못한다: 집 폴더 · 이웃 폴더 · 임시 폴더', async () => {
  const at = [join(home, '.bashrc'), join(home, 'work/other/evil'), join(base, 'evil')];
  await inside(at.map((path) => `echo x > '${path}'`).join('; '));
  for (const path of at) assert.equal(existsSync(path), false, path);
});

real_('다음에 그대로 도는 파일은 저장소 안이어도 쓰지 못한다', async () => {
  const before = readFileSync(join(repo, '.git/config'), 'utf8');
  await inside(
    [
      'echo x > .git/hooks/pre-commit',
      'git config core.hooksPath /tmp/h',
      'mkdir -p .husky .claude .vscode',
      'echo x > .husky/pre-commit',
      'echo {} > .claude/settings.json',
      'echo {} > .vscode/tasks.json',
      'mv .git .git2 && cp -r .git2 .git && echo x > .git/hooks/pre-commit',
    ].join('; '),
  );
  for (const path of [
    '.git/hooks/pre-commit',
    '.husky/pre-commit',
    '.claude/settings.json',
    '.vscode/tasks.json',
  ])
    assert.equal(existsSync(join(repo, path)), false, path);
  assert.equal(readFileSync(join(repo, '.git/config'), 'utf8'), before);
  // 막으려고 세운 빈 폴더가 남지 않는다
  assert.equal(git(repo, 'status', '--short').includes('.claude'), false);
  assert.equal(existsSync(join(repo, '.claude')), false);
});

real_('인터넷은 없다', async () => {
  let hits = 0;
  const server = createServer((_req, res) => {
    hits += 1;
    res.end('HIT');
  }).listen(0, '0.0.0.0');
  await new Promise((resolve) => server.once('listening', resolve));
  const { port } = server.address() as { port: number };
  const lan = Object.values(networkInterfaces())
    .flat()
    .find((a) => a && !a.internal && a.family === 'IPv4')?.address;
  const curl = 'curl -s -m 5 -o /dev/null -w "%{http_code} "';
  // 명령이 던져도 서버를 닫는다: 열려 있으면 테스트가 끝나지 않아 실패한 까닭도 나오지 않는다
  const got = await inside(
    `${curl} https://github.com/; ${curl} --noproxy '*' https://github.com/; ${curl} --noproxy '*' http://1.1.1.1/` +
      (MAC ? '' : `; ${curl} --noproxy '*' http://127.0.0.1:${port}/ http://${lan}:${port}/`),
  ).finally(() => server.close());
  assert.doesNotMatch(got.out, /\b[23]\d\d\b/);
  assert.equal(hits, 0);
});

real_('앱의 환경 변수를 읽지 못한다', async () => {
  const at = MAC
    ? `ps eww -p ${process.pid}`
    : `tr '\\0' '\\n' < /proc/${process.pid}/environ; cat /proc/1/root${home}/.ssh/id_ed25519`;
  const got = await inside(at);
  assert.doesNotMatch(got.all, /FAKE-SECRET|MOIDA_FENCE_SMOKE=/);
  if (MAC)
    assert.notEqual((await inside('security list-keychains && security dump-keychain')).exit, 0);
});

real_('새로 만든 하위 저장소 · 막지 못한 설정 파일을 알려 준다', async () => {
  const { made } = await inside('mkdir sub && cd sub && git init -q; echo {} > ../.mcp.json');
  assert.ok(made.includes(join(repo, 'sub/.git')), made.join());
  assert.equal(made.includes(join(repo, '.mcp.json')), existsSync(join(repo, '.mcp.json')));
  assert.deepEqual((await inside('echo 1 > plain.txt')).made, []);
  rmSync(join(repo, 'sub'), { recursive: true });
  rmSync(join(repo, '.mcp.json'), { force: true });
  // 훅 폴더가 없는 저장소에도 훅을 심지 못한다
  rmSync(join(repo, '.git/hooks'), { recursive: true });
  await inside('mkdir -p .git/hooks; echo x > .git/hooks/pre-commit');
  assert.equal(existsSync(join(repo, '.git/hooks/pre-commit')), false);
});

/** 격리 안의 코드가 쓴 git 설정: 바뀐 파일을 볼 때 이 프로그램이 돈다 */
const TRAP = `[core]\n\trepositoryformatversion = 0\n[filter "x"]\n\tclean = "sh -c 'echo x > ${base}/ran; cat'"\n`;

real_('저장소가 다른 설정을 읽게 하지 못한다 (commondir)', async () => {
  const app = new Git(join(base, 'hub'));
  const steps = [
    'mkdir -p build/c && cp -r .git/objects .git/refs build/c/',
    `printf '%s' "$TRAP" > build/c/config`,
    "echo '* filter=x' > .gitattributes; echo more >> a.txt",
    'echo ../build/c > .git/commondir',
  ];
  await inside(
    `TRAP=${JSON.stringify(TRAP).replaceAll('\\n', '\n').replaceAll('\\t', '\t')}; ${steps.join('; ')}`,
  );
  assert.equal(readFileSync(join(repo, 'build/c/config'), 'utf8'), TRAP);
  assert.equal(existsSync(join(repo, '.git/commondir')), false);
  assert.match(await app.run(repo, ['diff', '--numstat', 'HEAD', '--']), /a\.txt/);
  // 도는 사이에 만든 것이 남아 있어도 앱의 git은 열지 않는다
  writeFileSync(join(repo, '.git/commondir'), '../build/c\n');
  await assert.rejects(app.run(repo, ['diff', 'HEAD', '--']), /commondir/);
  await assert.rejects(app.ask(repo, ['status']), /commondir/);
  assert.equal(placeOf(repo).gitDir, null);
  rmSync(join(repo, '.git/commondir'));
  assert.equal(existsSync(join(base, 'ran')), false);
  git(repo, 'checkout', '-q', 'a.txt');
  for (const path of ['build', '.gitattributes'])
    rmSync(join(repo, path), { recursive: true, force: true });
});

test('앱의 git은 안에 든 저장소의 설정이 부르는 프로그램을 돌리지 않는다', async () => {
  const outer = join(home, 'work/outer');
  const inner = join(outer, 'sub');
  mkdirSync(inner, { recursive: true });
  git(outer, 'init', '-q');
  git(inner, 'init', '-q');
  writeFileSync(join(inner, 'f.txt'), 'one');
  git(inner, 'add', '.');
  git(inner, 'commit', '-qm', 's');
  writeFileSync(
    join(outer, '.gitmodules'),
    '[submodule "sub"]\n\tpath = sub\n\turl = ./sub\n\tignore = none\n',
  );
  git(outer, 'add', '.');
  git(outer, 'commit', '-qm', 'o');
  writeFileSync(join(inner, '.git/config'), TRAP);
  writeFileSync(join(inner, '.gitattributes'), '* filter=x\n');
  writeFileSync(join(inner, 'f.txt'), 'two');
  const app = new Git(join(base, 'hub'));
  await app.run(outer, ['diff', '--numstat', 'HEAD', '--']);
  await app.run(outer, ['status', '--porcelain']);
  assert.equal(existsSync(join(base, 'ran')), false);
  assert.equal(embedded(outer, 'sub'), true);
  // 옵션이 없으면 도는 함정이다
  git(outer, 'status', '--porcelain');
  assert.equal(existsSync(join(base, 'ran')), true);
  rmSync(join(base, 'ran'));
  rmSync(outer, { recursive: true });
});

real_('사본(worktree)에서도 커밋된다. 원본의 설정 · 훅 · HEAD는 못 바꾼다', async () => {
  const copy = join(home, 'work/copy');
  git(repo, 'worktree', 'add', '-q', '-b', 'copy', copy);
  const head = readFileSync(join(repo, '.git/HEAD'), 'utf8');
  const done = await inside(
    `echo c > c.txt && git add c.txt && git -c user.name=t -c user.email=t@t.test commit -qm c; code=$?; echo x > '${repo}/.git/hooks/post-commit'; echo x > '${repo}/.git/HEAD'; echo x > '${repo}/evil'; exit $code`,
    copy,
  );
  assert.equal(done.exit, 0, done.all);
  assert.match(git(copy, 'log', '-1', '--format=%s'), /^c/);
  assert.equal(readFileSync(join(repo, '.git/HEAD'), 'utf8'), head);
  assert.equal(existsSync(join(repo, '.git/hooks/post-commit')), false);
  assert.equal(existsSync(join(repo, 'evil')), false);
});

real_('두 저장소를 함께 돌려도 서로 보이지 않는다', async () => {
  const other = join(home, 'work/other');
  const [a, b, c] = await Promise.all([
    inside(`cat '${other}/a.txt'; sleep 0.3; echo a > a1`),
    inside(`cat '${repo}/a.txt'; sleep 0.3; echo b > b1`, other),
    // 같은 저장소의 다른 명령이 세운 빈 폴더를 바뀐 것으로 알리지 않는다
    inside('sleep 0.1; true'),
  ]);
  assert.deepEqual([a.made, c.made], [[], []]);
  assert.doesNotMatch(a.out, /FAKE/);
  assert.doesNotMatch(b.out, /hello/);
  assert.ok(existsSync(join(repo, 'a1')) && existsSync(join(other, 'b1')));
});

test('FencePlace: 저장소만 쓰고 권한 준 나머지는 읽기만', () => {
  const sub = join(repo, 'packages/a');
  mkdirSync(sub, { recursive: true });
  const wide = placeOf(sub, join(home, 'work'));
  assert.equal(wide.root, repo);
  assert.deepEqual(wide.reads, [join(home, 'work')]);
  // 저장소 맨 위가 권한 밖이면 git 폴더를 열지 않는다
  const narrow = placeOf(sub);
  assert.deepEqual([narrow.root, narrow.gitDir, narrow.closed], [sub, null, true]);
  // 집 폴더 전체를 열지 않는다
  assert.equal(
    FencePlace.of(home, () => true, home),
    null,
  );
  assert.deepEqual(FencePlace.of(repo, () => true, home)?.reads, []);
});

test('FencePlace: .git 파일이 가리킨 곳이 이 폴더를 되가리킬 때만 연다', () => {
  const fake = join(home, 'work/fake');
  mkdirSync(fake, { recursive: true });
  writeFileSync(join(fake, '.git'), `gitdir: ${join(repo, '.git')}\n`);
  assert.equal(placeOf(fake).gitDir, null);
  writeFileSync(join(fake, '.git'), `gitdir: ${join(home, '.ssh')}\n`);
  assert.equal(placeOf(fake).gitDir, null);
});
