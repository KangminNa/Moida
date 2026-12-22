import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
    const hidden = pc.git('config', '--global', '--default', '', '--get', 'user.email');
    if (hidden === '') {
      assert.equal(await pc.no('commit', { paths: ['새.txt'], text: 'x' }), 'no_identity');
      assert.match(pc.git('-c', 'core.quotePath=false', 'status', '--porcelain'), /\?\? 새\.txt/);
    }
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
