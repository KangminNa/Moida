import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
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
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { FileUndo } from '../files/file-undo';
import type { Grant } from '../permits';
import { Protocol } from '../protocol';
import { Workspaces } from './workspaces';

// 작업 공간 (O2, docs/허브.md 5n): 진짜 git 저장소로 사본을 만들고 지운다

type Data = Record<string, unknown>;

const root = realpathSync(mkdtempSync(join(tmpdir(), 'moida-copy-')));
after(() => rmSync(root, { recursive: true, force: true }));

const git = (cwd: string, ...args: string[]): string =>
  execFileSync(
    'git',
    ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args],
    { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
  ).trim();

const grant = (target: string, mode: Grant['mode'] = 'write'): Grant => ({
  id: randomUUID(),
  hand: 'files',
  target,
  mode,
  localOff: false,
});

/** 저장소 하나와 앱 하나. 폴더 이름에 한글 · 빈칸이 있다 */
class Desk {
  readonly base = mkdtempSync(join(root, 'pc-'));
  readonly source = join(this.base, '내 코드', '우리 앱');
  changed = 0;
  spaces = this.open();

  constructor() {
    mkdirSync(this.source, { recursive: true });
    git(this.source, 'init', '-q', '-b', 'main');
    this.write('a.txt', '하나');
    this.write('.gitignore', '.env\nconf/\nnode_modules/\n');
    git(this.source, 'add', '.');
    git(this.source, 'commit', '-qm', '처음');
  }

  /** 앱을 (다시) 켠다 */
  open(): Workspaces {
    const home = join(this.base, 'home');
    const copies = join(this.base, 'Moida');
    const undo = new FileUndo(join(this.base, 'undo'));
    const spaces = new Workspaces(home, undo, () => this.changed++, copies);
    spaces.folders(false, [grant(join(this.base, '내 코드'))]);
    this.spaces = spaces;
    return spaces;
  }

  write(path: string, text: string, dir = this.source): void {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), text);
  }

  async send(type: string, data: Data): Promise<Data> {
    const id = randomUUID();
    assert.deepEqual(Protocol.problems('down', { type, id, data }), []);
    let got: Data | null = null;
    await this.spaces.handle({ type, id, data }, (kind, answer) => {
      got = Protocol.up(kind, answer).data;
    });
    assert.ok(got, '답이 왔다');
    assert.equal((got as Data).re, id);
    return got;
  }

  make(over: Data = {}): Promise<Data> {
    const ask = { workspaceId: randomUUID(), source: this.source, branch: 'moida/1222-ab12' };
    return this.send('workspace.make', { ...ask, from: null, ...over });
  }

  remove(made: Data, confirm = false): Promise<Data> {
    const { workspaceId, path } = made;
    return this.send('workspace.remove', { workspaceId, path, confirm });
  }
}

const refusal = (answer: Data) =>
  answer.refused as { code: string; files: string[]; count: number };

describe('작업 공간', () => {
  test('원본의 지금 커밋에서 사본과 브랜치를 만든다. 커밋하지 않은 것은 가져오지 않는다', async () => {
    const pc = new Desk();
    pc.write('a.txt', '바뀜');
    const id = randomUUID();
    const made = await pc.make({ workspaceId: id });
    assert.equal(made.state, 'ready', String(made.error));
    const path = made.path as string;
    assert.equal(path, join(pc.base, 'Moida', '우리 앱', 'ab12'));
    assert.equal(readFileSync(join(path, 'a.txt'), 'utf8'), '하나');
    assert.equal(git(path, 'branch', '--show-current'), 'moida/1222-ab12');
    assert.equal(made.base, git(pc.source, 'rev-parse', 'HEAD'));
    assert.equal(readFileSync(join(pc.source, 'a.txt'), 'utf8'), '바뀜', '원본은 그대로');
    assert.equal(pc.changed, 1);
    // 같은 요청은 같은 사본, 앱을 다시 켜도
    assert.equal((await pc.make({ workspaceId: id })).path, path);
    pc.open();
    assert.equal((await pc.make({ workspaceId: id })).path, path);
    assert.equal(git(pc.source, 'worktree', 'list').split('\n').length, 2);
  });

  test('앱 화면이 보는 사본은 시작한 커밋과 견준다 (5d-2장)', async () => {
    const pc = new Desk();
    const path = (await pc.make()).path as string;
    pc.write('b.txt', '새', path);
    git(path, 'add', '.');
    git(path, 'commit', '-qm', '한 일');
    const see = async (dir: string) =>
      (await pc.spaces.seeCode(dir, { what: 'changes', path: '' })).value as Data;
    assert.deepEqual((await see(path)).commits, ['한 일']);
    assert.deepEqual((await see(pc.source)).files, []);
  });

  test('권한: 원본을 덮는 쓰기 권한이 있을 때만 만들고, 사본도 그 권한을 따른다', async () => {
    const pc = new Desk();
    const path = (await pc.make()).path as string;
    const write = [grant(pc.source)];
    assert.ok(pc.spaces.folders(false, write).includes(path));
    assert.ok(!pc.spaces.folders(true, write).includes(path), '멈추면 없다');
    assert.deepEqual(pc.spaces.folders(false, [grant(pc.source, 'read')]), []);
    assert.equal((await pc.make()).state, 'failed');
    const look = await pc.send('repo.look', { path: pc.source, base: null });
    assert.equal(look.reason, 'not_granted');
  });

  test('저장소 보기: 브랜치 · 바뀐 파일 수, 사본은 쌓은 커밋 수', async () => {
    const pc = new Desk();
    git(pc.source, 'branch', 'dev');
    pc.write('a.txt', '바뀜');
    pc.write('새 파일.txt', '새것');
    const look = await pc.send('repo.look', { path: pc.source, base: null });
    assert.deepEqual([look.git, look.reason, look.branch, look.changed], [true, null, 'main', 2]);
    assert.deepEqual([...(look.branches as string[])].sort(), ['dev', 'main']);
    const made = await pc.make({ from: 'dev' });
    const path = made.path as string;
    pc.write('b.txt', '둘', path);
    git(path, 'add', '.');
    git(path, 'commit', '-qm', '둘');
    const copy = await pc.send('repo.look', { path, base: made.base });
    assert.deepEqual([copy.ahead, copy.changed], [1, 0]);
  });

  test('만들 수 없는 폴더: 저장소가 아님 · 안쪽 폴더 · 커밋 없음 · 서브모듈 · 없는 폴더', async () => {
    const pc = new Desk();
    const at = (name: string) => join(pc.base, '내 코드', name);
    mkdirSync(at('빈 폴더'));
    mkdirSync(at('새 저장소'));
    git(at('새 저장소'), 'init', '-q');
    pc.write('안/c.txt', '셋');
    const reason = async (path: string) =>
      (await pc.send('repo.look', { path, base: null })).reason;
    assert.equal(await reason(at('빈 폴더')), 'not_a_repo');
    assert.equal(await reason(at('새 저장소')), 'empty');
    assert.equal(await reason(at('없음')), 'no_folder');
    assert.equal(await reason(join(pc.source, '안')), 'subfolder');
    pc.write('.gitmodules', '');
    assert.equal(await reason(pc.source), 'submodules');
    const made = await pc.make();
    assert.deepEqual([made.state, made.path], ['failed', null]);
    assert.match(String(made.error), /서브모듈/);
  });

  test('사본에서 할 수 있는 폴더인가: 저장소면 예, 아니면 아니오, 볼 수 없거나 없는 폴더면 모름 (8q장)', async () => {
    const pc = new Desk();
    const plain = join(pc.base, '내 코드', '문서');
    mkdirSync(plain);
    assert.equal(await pc.spaces.canCopy(pc.source), true);
    assert.equal(await pc.spaces.canCopy(plain), false);
    assert.equal(await pc.spaces.canCopy(join(pc.base, '내 코드', '없음')), null);
    assert.equal(await pc.spaces.canCopy(pc.base), null, '권한을 주지 않은 폴더');
    pc.spaces.folders(true, [grant(pc.source)]);
    assert.equal(await pc.spaces.canCopy(pc.source), null, '멈춘 동안');
  });

  test('이미 있는 브랜치 · 없는 시작 브랜치 · 옵션처럼 생긴 이름은 만들지 않는다', async () => {
    const pc = new Desk();
    assert.match(String((await pc.make({ branch: 'main' })).error), /이미 있는/);
    assert.match(String((await pc.make({ from: '없음' })).error), /없는 브랜치/);
    assert.match(String((await pc.make({ branch: '--orphan' })).error), /쓸 수 없는/);
    assert.match(String((await pc.make({ branch: '@{-1}' })).error), /쓸 수 없는/);
    assert.equal(git(pc.source, 'worktree', 'list').split('\n').length, 1);
  });

  test('.worktreeinclude의 무시하는 파일만 가져온다. 밖 · 링크 · 커밋한 파일은 건너뛴다', async () => {
    const pc = new Desk();
    writeFileSync(join(pc.base, 'secret'), '밖');
    pc.write('.env', 'KEY=1');
    pc.write('conf/local.json', '{}');
    pc.write('메모.txt', '무시하지 않는 새 파일');
    symlinkSync(join(pc.base, 'secret'), join(pc.source, 'conf', 'link'));
    const lines = ['# 설정', '.env', 'conf', 'a.txt', '메모.txt', '../../secret', '없는 파일'];
    pc.write('.worktreeinclude', lines.join('\r\n'));
    const made = await pc.make();
    assert.equal(made.state, 'ready', String(made.error));
    const path = made.path as string;
    assert.equal(readFileSync(join(path, '.env'), 'utf8'), 'KEY=1');
    assert.ok(existsSync(join(path, 'conf/local.json')));
    assert.ok(!existsSync(join(path, 'conf/link')));
    assert.ok(!existsSync(join(path, '메모.txt')));
    // 가져온 파일이 그대로면 묻지 않고 지운다
    assert.equal((await pc.remove(made)).state, 'removed');
  });

  test('지우기: 커밋하지 않은 파일이 있으면 confirm이어도 지우지 않는다', async () => {
    const pc = new Desk();
    const made = await pc.make();
    const path = made.path as string;
    pc.write('새 일.txt', '아직', path);
    for (const confirm of [false, true]) {
      const no = await pc.remove(made, confirm);
      assert.deepEqual(refusal(no), { code: 'dirty', files: ['새 일.txt'], count: 1 });
      assert.equal(no.state, 'ready');
    }
    assert.ok(existsSync(join(path, '새 일.txt')));
  });

  test('지우기: 가져온 파일이 바뀌었으면 막고, 다른 무시하는 파일은 확인을 받는다', async () => {
    const pc = new Desk();
    pc.write('.env', 'KEY=1');
    pc.write('.worktreeinclude', '.env');
    const made = await pc.make();
    const path = made.path as string;
    pc.write('.env', 'KEY=2222', path);
    assert.equal(refusal(await pc.remove(made, true)).code, 'copied_changed');
    rmSync(join(path, '.env'));
    pc.write('node_modules/x/index.js', '', path);
    assert.deepEqual(refusal(await pc.remove(made)), {
      code: 'leftover',
      files: ['node_modules/'],
      count: 1,
    });
    assert.equal((await pc.remove(made, true)).state, 'removed');
    assert.ok(!existsSync(path));
  });

  test('지우기: 합치지 않은 커밋은 브랜치에 남고, 브랜치 없는 커밋이 있으면 지우지 않는다', async () => {
    const pc = new Desk();
    const id = randomUUID();
    const made = await pc.make({ workspaceId: id });
    const path = made.path as string;
    git(path, 'checkout', '-q', '--detach');
    pc.write('b.txt', '둘', path);
    git(path, 'add', '.');
    git(path, 'commit', '-qm', '둘');
    assert.equal(refusal(await pc.remove(made, true)).code, 'detached');
    const tip = git(path, 'rev-parse', 'HEAD');
    git(path, 'checkout', '-q', '-B', 'moida/1222-ab12');
    assert.equal((await pc.remove(made)).state, 'removed');
    assert.equal(git(pc.source, 'rev-parse', 'moida/1222-ab12'), tip);
    assert.equal((await pc.remove(made)).state, 'removed', '두 번 지워도 같다');
    // 다시 만들면 그 브랜치를 잇는다
    const again = await pc.make({ workspaceId: id });
    assert.equal(again.state, 'ready', String(again.error));
    assert.equal(git(again.path as string, 'rev-parse', 'HEAD'), tip);
  });

  test('만들다 꺼졌으면 다음에 버리고 다시 만든다. 손으로 지운 사본도 다시 만든다', async () => {
    const pc = new Desk();
    const id = randomUUID();
    const made = await pc.make({ workspaceId: id });
    const path = made.path as string;
    const book = join(pc.base, 'home', 'workspaces.json');
    writeFileSync(book, readFileSync(book, 'utf8').replace('"ready"', '"making"'));
    pc.write('반쯤', '', path);
    pc.open();
    const again = await pc.make({ workspaceId: id });
    assert.equal(again.state, 'ready', String(again.error));
    assert.ok(!existsSync(join(path, '반쯤')));
    rmSync(path, { recursive: true });
    assert.equal((await pc.make({ workspaceId: id })).state, 'ready');
    assert.ok(existsSync(path));
  });

  test('저장소의 훅은 돌리지 않고, 이미 있는 폴더에는 만들지 않는다', async () => {
    const pc = new Desk();
    const hook = '#!/bin/sh\ntouch "$(git rev-parse --show-toplevel)/hooked"\n';
    writeFileSync(join(pc.source, '.git/hooks/post-checkout'), hook, { mode: 0o755 });
    const taken = join(pc.base, 'Moida', '우리 앱', 'ab12');
    mkdirSync(taken, { recursive: true });
    writeFileSync(join(taken, '내 파일'), '');
    const made = await pc.make();
    assert.equal(made.state, 'ready', String(made.error));
    assert.notEqual(made.path, taken);
    assert.ok(existsSync(join(taken, '내 파일')));
    assert.ok(!existsSync(join(made.path as string, 'hooked')));
  });

  test('장부에 없는 사본은 지우지 않는다', async () => {
    const pc = new Desk();
    const path = join(pc.base, 'Moida', '우리 앱', 'zz');
    mkdirSync(path, { recursive: true });
    const no = await pc.send('workspace.remove', {
      workspaceId: randomUUID(),
      path,
      confirm: true,
    });
    assert.equal(no.state, 'failed');
    assert.ok(existsSync(path));
    const none = { workspaceId: randomUUID(), path: null, confirm: false };
    assert.equal((await pc.send('workspace.remove', none)).state, 'removed');
  });
});
