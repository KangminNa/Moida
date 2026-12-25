import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, test } from 'node:test';
import { FileUndo } from '../files/file-undo';
import { Protocol } from '../protocol';
import { Git } from '../workspace/git';
import { CodeDesk } from './code-desk';

// 커밋과 올리기 (O3b, docs/허브.md 5o): 진짜 git 저장소와 그 옆의 원격(bare)에 한다

// biome-ignore lint/suspicious/noExplicitAny: 앱의 답을 읽는 테스트 (모양은 Protocol과 assert가 본다)
type Json = Record<string, any>;

const root = realpathSync(mkdtempSync(join(tmpdir(), 'moida-ship-')));
after(() => rmSync(root, { recursive: true, force: true }));
// 시험을 돌리는 사람의 git 설정(이름 · 메일)을 읽지 않는다: 이름이 없는 컴퓨터도 여기서 같게 본다
process.env.HOME = root;
process.env.XDG_CONFIG_HOME = root;

class Pc {
  readonly base = mkdtempSync(join(root, 'pc-')).replace(/\\/g, '/');
  readonly dir = `${this.base}/내 앱`;
  readonly remote = `${this.base}/me/app.git`;
  readonly desk = new CodeDesk(
    new Git(join(this.base, 'home')),
    new FileUndo(join(this.base, 'undo')),
    (path) => path.startsWith(this.base),
  );

  constructor(branch = 'moida/1222-ab12') {
    mkdirSync(this.dir, { recursive: true });
    mkdirSync(this.remote, { recursive: true });
    this.run(this.remote, 'init', '-q', '--bare', '-b', 'main');
    this.git('init', '-q', '-b', 'main');
    for (const [key, value] of [
      ['user.name', 't'],
      ['user.email', 't@example.com'],
      ['commit.gpgsign', 'false'],
      ['core.autocrlf', 'false'],
    ] as const)
      this.git('config', key, value);
    this.write('a.txt', '하나\n');
    this.write('b.txt', '둘\n');
    this.git('add', '-A');
    this.git('commit', '-qm', '처음');
    this.git('remote', 'add', 'origin', this.remote);
    this.git('push', '-q', 'origin', 'main');
    if (branch !== 'main') this.git('switch', '-qc', branch);
  }

  run(cwd: string, ...args: string[]): string {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  }

  git(...args: string[]): string {
    return this.run(this.dir, ...args);
  }

  write(path: string, text: string): void {
    writeFileSync(join(this.dir, path), text);
  }

  async ask(op: string, over: Json = {}): Promise<Json> {
    const none = { path: null, paths: [], since: null, find: null, sha: null, text: null };
    const msg = {
      type: 'code.ask',
      id: randomUUID(),
      data: { op, dir: this.dir, ...none, ...over },
    };
    assert.deepEqual(Protocol.problems('down', msg), []);
    let got: Json = {};
    await this.desk.handle(msg, (data) => {
      got = Protocol.up('code.state', data).data;
    });
    return got;
  }

  async ok(op: string, over: Json = {}): Promise<Json> {
    const { refused, message, value } = await this.ask(op, over);
    assert.equal(refused, null, `${refused} ${message}`);
    return value.ship;
  }

  async no(op: string, over: Json = {}): Promise<string> {
    return (await this.ask(op, over)).refused;
  }

  /** 마지막 커밋의 파일들 */
  get last(): string[] {
    return this.git('-c', 'core.quotePath=false', 'show', '--name-status', '--format=', 'HEAD')
      .split('\n')
      .filter(Boolean)
      .sort();
  }
}

describe('커밋 (code.ask commit)', () => {
  test('고른 파일만: 고친 것 · 지운 것 · 새 파일. 따로 담아 둔 파일은 그대로', async () => {
    const pc = new Pc();
    pc.write('담음.txt', '담음\n');
    pc.git('add', '담음.txt');
    pc.write('a.txt', '고침\n');
    pc.write('새 [것]*.txt', '새로\n');
    pc.write('남김.txt', '남김\n');
    rmSync(join(pc.dir, 'b.txt'));
    const paths = ['a.txt', 'b.txt', '새 [것]*.txt'];
    const ship = await pc.ok('commit', { paths, text: '제목\n\n# 본문' });
    assert.deepEqual([ship.subject, ship.ahead, ship.pushed], ['제목', 1, false]);
    assert.deepEqual(pc.last, ['A\t새 [것]*.txt', 'D\tb.txt', 'M\ta.txt']);
    assert.equal(pc.git('log', '-1', '--format=%b'), '# 본문');
    const left = pc.git('-c', 'core.quotePath=false', 'status', '--porcelain').split('\n');
    assert.deepEqual(left.sort(), ['?? 남김.txt', 'A  담음.txt']);
    assert.equal(await pc.no('commit', { paths: ['a.txt'], text: 'x' }), 'nothing_to_commit');
  });

  test('비밀 파일 · 폴더 밖 · 브랜치 없음은 하지 않고, 실패하면 새 파일을 담아 두지 않는다', async () => {
    const pc = new Pc();
    pc.write('.env', 'KEY=1\n');
    pc.write('새.txt', 'x\n');
    assert.equal(await pc.no('commit', { paths: ['.env'], text: 'x' }), 'secret_file');
    assert.notEqual(await pc.no('commit', { paths: ['../밖.txt'], text: 'x' }), null);
    pc.git('config', 'user.useConfigOnly', 'true');
    pc.git('config', '--unset', 'user.email');
    assert.equal(await pc.no('commit', { paths: ['새.txt'], text: 'x' }), 'no_identity');
    assert.match(pc.git('-c', 'core.quotePath=false', 'status', '--porcelain'), /\?\? 새\.txt/);
    pc.git('config', 'user.email', 't@example.com');
    pc.git('switch', '-q', '--detach');
    assert.equal(await pc.no('commit', { paths: ['새.txt'], text: 'x' }), 'no_branch');
  });

  test('커밋이 없는 저장소의 첫 커밋', async () => {
    const pc = new Pc();
    pc.git('switch', '-q', '--orphan', 'first');
    pc.write('처음.txt', 'x\n');
    const ship = await pc.ok('commit', { paths: ['처음.txt'], text: '첫' });
    assert.deepEqual([ship.branch, ship.subject], ['first', '첫']);
    assert.deepEqual(pc.last, ['A\t처음.txt']);
  });
});

describe('올리기 (code.ask push)', () => {
  test('같은 이름의 브랜치로. 두 번 눌러도 한 번이고, 저장소의 훅은 돌지 않는다', async () => {
    const pc = new Pc();
    pc.git('config', 'remote.origin.fetch', '+refs/heads/main:refs/remotes/origin/main');
    writeFileSync(join(pc.dir, '.git/hooks/pre-push'), '#!/bin/sh\nexit 1\n');
    chmodSync(join(pc.dir, '.git/hooks/pre-push'), 0o755);
    pc.write('a.txt', '고침\n');
    await pc.ok('commit', { paths: ['a.txt'], text: '고침' });
    const [one, two] = await Promise.all([pc.ok('push'), pc.ok('push')]);
    assert.deepEqual(one, two);
    assert.deepEqual([one?.ahead, one?.pushed, one?.base], [0, true, 'main']);
    const there = pc.run(pc.remote, 'rev-parse', 'refs/heads/moida/1222-ab12');
    assert.equal(there, pc.git('rev-parse', 'HEAD'));
    assert.deepEqual([(await pc.ok('ship')).ahead, (await pc.ok('ship')).pushed], [0, true]);
  });

  test('기본 브랜치에는 올리지 않는다 (이름이 main이 아니어도)', async () => {
    const pc = new Pc('main');
    assert.equal(await pc.no('push'), 'default_branch');
    const other = new Pc('trunk');
    other.run(other.remote, 'branch', 'trunk', 'main');
    other.run(other.remote, 'symbolic-ref', 'HEAD', 'refs/heads/trunk');
    assert.equal(await other.no('push'), 'default_branch');
  });

  test('원격에 다른 커밋이 있으면 덮지 않는다. 원격이 없거나 닿지 않으면 까닭', async () => {
    const pc = new Pc();
    pc.write('a.txt', '남의 것\n');
    pc.git('commit', '-qam', '남');
    pc.git('push', '-q', 'origin', 'HEAD');
    const theirs = pc.git('rev-parse', 'HEAD');
    pc.git('reset', '-q', '--hard', 'HEAD~1');
    pc.write('b.txt', '내 것\n');
    await pc.ok('commit', { paths: ['b.txt'], text: '나' });
    assert.equal(await pc.no('push'), 'push_behind');
    assert.equal(pc.run(pc.remote, 'rev-parse', 'refs/heads/moida/1222-ab12'), theirs);
    pc.git('remote', 'set-url', 'origin', `${pc.base}/없음.git`);
    assert.equal(await pc.no('push'), 'push_refused');
    pc.git('remote', 'remove', 'origin');
    assert.equal(await pc.no('push'), 'no_remote');
    assert.equal((await pc.ok('ship')).repo, null);
  });

  test('CI 실패 고치기(O6a): 회차의 커밋만 그 PR의 브랜치 · 저장소로 올린다', async () => {
    const pc = new Pc();
    const find = 'moida/1222-ab12';
    const onRemote = () => pc.run(pc.remote, 'rev-parse', `refs/heads/${find}`);
    const commit = (path: string, text: string) => {
      mkdirSync(dirname(join(pc.dir, path)), { recursive: true });
      pc.write(path, text);
      pc.git('add', '-A');
      pc.git('commit', '-qm', path);
      return pc.git('rev-parse', 'HEAD');
    };
    commit('test/a.test.ts', '검사\n');
    // 주소는 GitHub로 보이고 올리기는 옆의 bare로 간다
    const ssh = join(pc.base, 'ssh.sh').replace(/\\/g, '/');
    writeFileSync(ssh, `for last; do :; done\ncd '${pc.base}' && eval "$last"\n`);
    pc.git('config', 'core.sshCommand', `sh '${ssh}'`);
    pc.git('remote', 'set-url', 'origin', 'git@github.com:me/app.git');
    await pc.ok('push');
    const pr = pc.git('rev-parse', 'HEAD');
    const text = 'github.com/Me/app';
    /** PR의 커밋(since)에서 시작해 sha까지 고친 회차 */
    const fix = (since: string, sha: string, over: Json = {}) => ({
      ...{ find, since, start: since, sha, text },
      ...over,
    });
    assert.equal(await pc.no('push_fix', fix(pr, pr)), 'nothing_new');
    const fixed = commit('a.txt', '고침\n');
    assert.equal(await pc.no('push_fix', fix(pr, fixed, { find: 'other' })), 'other_branch');
    const other = { text: 'github.com/me/other' };
    assert.equal(await pc.no('push_fix', fix(pr, fixed, other)), 'other_repo');
    assert.equal(await pc.no('push_fix', fix('a'.repeat(40), fixed)), 'moved');
    assert.equal(await pc.no('push_fix', fix(pr, 'a'.repeat(40))), 'moved', '폴더에 없는 커밋');
    // 어디까지인지 알리지 않는 옛 서버의 부탁은 아무것도 올리지 않는다
    assert.equal(await pc.no('push_fix', { find, since: pr, text }), 'moved');
    const after = commit('b.txt', '사람이 그 뒤에 더한 커밋\n');
    const ship = await pc.ok('push_fix', fix(pr, fixed));
    assert.deepEqual([ship.head, onRemote()], [fixed, fixed], '그 회차까지만');
    assert.deepEqual([ship.pushed, ship.ahead], [true, 1]);
    // 다음 회차는 올리지 않은 커밋이 이미 있는 채로 시작했다: 사람이 보고 올린다
    const next = commit('a.txt', '또 고침\n');
    assert.equal(await pc.no('push_fix', fix(fixed, next, { start: after })), 'unpushed');
    assert.equal(await pc.no('push_fix', fix(fixed, next, { start: 'x' })), 'unpushed');
    assert.equal(onRemote(), fixed);

    // 새 테스트를 더하는 것은 올리고, 있던 테스트나 CI 설정을 바꾸면 사람이 본다
    await pc.ok('push');
    const more = commit('test/b.test.ts', '새 검사\n');
    assert.equal((await pc.ok('push_fix', fix(next, more))).head, more);
    const loose = commit('test/a.test.ts', '느슨하게\n');
    assert.equal(await pc.no('push_fix', fix(more, loose)), 'needs_person');
    pc.git('reset', '-q', '--hard', more);
    const config = commit('.github/workflows/ci.yml', 'on: push\n');
    assert.equal(await pc.no('push_fix', fix(more, config)), 'needs_person');
    // 검사가 돌리는 명령을 비우면 검사는 통과한다
    pc.git('reset', '-q', '--hard', more);
    const emptied = commit('package.json', '{"scripts":{"test":"true"}}\n');
    assert.equal(await pc.no('push_fix', fix(more, emptied)), 'needs_person');
    assert.equal(onRemote(), more);
  });

  test('이어 고친 커밋을 올리는 동안 PR에 다른 커밋이 올라와 있으면 덮지 않는다', async () => {
    const pc = new Pc();
    const find = 'moida/1222-ab12';
    const ssh = join(pc.base, 'ssh.sh').replace(/\\/g, '/');
    writeFileSync(ssh, `for last; do :; done\ncd '${pc.base}' && eval "$last"\n`);
    pc.git('config', 'core.sshCommand', `sh '${ssh}'`);
    pc.git('remote', 'set-url', 'origin', 'git@github.com:me/app.git');
    pc.write('a.txt', 'PR\n');
    pc.git('commit', '-qam', 'PR');
    await pc.ok('push');
    const since = pc.git('rev-parse', 'HEAD');
    // 다른 곳에서 PR 브랜치를 되돌렸다: 보통 push면 앞으로 간 것으로 보고 되살린다
    const before = pc.git('rev-parse', 'HEAD~1');
    pc.run(pc.remote, 'update-ref', `refs/heads/${find}`, before);
    pc.write('a.txt', '고침\n');
    pc.git('commit', '-qam', '고침');
    const sha = pc.git('rev-parse', 'HEAD');
    const ask = { find, since, start: since, sha, text: 'github.com/me/app' };
    assert.equal(await pc.no('push_fix', ask), 'push_behind');
    assert.equal(pc.run(pc.remote, 'rev-parse', `refs/heads/${find}`), before);
  });

  test('주소에서 호스트와 이름만 읽고, 주소에 든 자격은 답에도 오류에도 없다', async () => {
    const pc = new Pc();
    const repo = { host: 'github.com', name: 'me/app' };
    for (const url of [
      'https://github.com/me/app.git',
      'https://me:secret-token@github.com/me/app',
      'git@github.com:me/app.git',
      'ssh://git@github.com:22/me/app.git',
    ]) {
      pc.git('remote', 'set-url', 'origin', url);
      assert.deepEqual((await pc.ok('ship')).repo, repo, url);
    }
    pc.git('remote', 'set-url', 'origin', 'http://me:secret-token@127.0.0.1:9/me/app.git');
    const answer = await pc.ask('push');
    assert.equal(answer.refused, 'push_refused');
    assert.doesNotMatch(JSON.stringify(answer), /secret-token/);
  });
});
