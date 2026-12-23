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
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { FileUndo } from '../files/file-undo';
import { Protocol } from '../protocol';
import { Workspaces } from './workspaces';

// 나눈 일 모으기 (O4a, docs/허브.md 5s): 진짜 git 저장소로 나누고 합친다

type Data = Record<string, unknown>;

const root = realpathSync(mkdtempSync(join(tmpdir(), 'moida-gather-')));
after(() => rmSync(root, { recursive: true, force: true }));

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();

const put = (dir: string, path: string, text: string) => {
  mkdirSync(join(dir, path, '..'), { recursive: true });
  writeFileSync(join(dir, path), text);
};
const read = (dir: string, path: string) => readFileSync(join(dir, path), 'utf8');

/** 저장소 하나 · 세션의 사본(S) 하나를 둔 앱 */
class Desk {
  readonly base = mkdtempSync(join(root, 'pc-'));
  readonly source = join(this.base, 'app');
  readonly main = randomUUID();
  home = '';
  spaces = this.open();
  private n = 0;

  constructor() {
    mkdirSync(this.source, { recursive: true });
    git(this.source, 'init', '-q', '-b', 'main');
    git(this.source, 'config', 'commit.gpgsign', 'false');
    put(this.source, 'a.txt', '하나\n');
    put(this.source, '.gitignore', 'node_modules/\n');
    git(this.source, 'add', '.');
    git(this.source, 'commit', '-qm', '처음');
  }

  static async ready(): Promise<Desk> {
    const pc = new Desk();
    const made = await pc.send('workspace.make', {
      workspaceId: pc.main,
      source: pc.source,
      branch: 'moida/1223-aaaa',
      from: null,
    });
    pc.home = made.path as string;
    return pc;
  }

  /** 앱을 (다시) 켠다 */
  open(): Workspaces {
    const undo = new FileUndo(join(this.base, 'undo'));
    const at = [join(this.base, 'home'), undo, () => {}, join(this.base, 'Moida'), 0] as const;
    this.spaces = new Workspaces(...at);
    const grant = { id: randomUUID(), hand: 'files', target: this.source } as const;
    this.spaces.folders(false, [{ ...grant, mode: 'write', localOff: false }]);
    return this.spaces;
  }

  async send(type: string, data: Data): Promise<Data> {
    const id = randomUUID();
    assert.deepEqual(Protocol.problems('down', { type, id, data }), []);
    let got: Data = {};
    await this.spaces.handle({ type, id, data }, (kind, answer) => {
      assert.deepEqual(Protocol.problems('up', { type: kind, id, data: answer }), []);
      got = answer;
    });
    return got;
  }

  /** 나눈 일의 사본 */
  async part(): Promise<{ id: string; dir: string; branch: string }> {
    const id = randomUUID();
    this.n += 1;
    const branch = `moida/1223-bbb${this.n}`;
    const ask = { workspaceId: id, source: this.source, branch, from: null, parent: this.main };
    const made = await this.send('workspace.make', ask);
    assert.equal(made.state, 'ready', String(made.error));
    return { id, dir: made.path as string, branch };
  }

  close(workspaceId: string): Promise<Data> {
    return this.send('workspace.close', { workspaceId });
  }

  gather(workspaceId: string, check = false): Promise<Data> {
    return this.send('workspace.gather', { workspaceId, parentId: this.main, check });
  }
}

const merge = (answer: Data) => answer.merge as { state: string; files: string[] };

describe('나눈 일 모으기', () => {
  test('나누기 전에 세션의 남은 변경을 커밋하고, 나눈 사본은 거기서 시작한다. 비밀 파일은 커밋하지 않는다', async () => {
    const pc = await Desk.ready();
    put(pc.home, 'plan.txt', '계획');
    put(pc.home, '.env', 'KEY=1');
    const part = await pc.part();
    assert.equal(read(part.dir, 'plan.txt'), '계획');
    assert.equal(existsSync(join(part.dir, '.env')), false);
    assert.equal(git(pc.home, 'log', '-1', '--format=%s'), '나누기 전');
    assert.equal(git(pc.home, 'status', '--porcelain'), '?? .env');
    assert.equal(git(pc.source, 'log', '-1', '--format=%s', 'main'), '처음', '원본은 그대로');
  });

  test('둘이 함께 끝나도 차례로 합치고, 다 합친 사본은 치우되 브랜치는 남긴다', async () => {
    const pc = await Desk.ready();
    const one = await pc.part();
    const two = await pc.part();
    put(one.dir, 'one.txt', '1');
    put(two.dir, 'two.txt', '2');
    git(two.dir, 'add', '.');
    git(two.dir, 'commit', '-qm', '둘');
    const [a, b] = await Promise.all([pc.gather(one.id), pc.gather(two.id)]);
    assert.deepEqual([merge(a).state, a.state], ['merged', 'removed'], String(a.error));
    assert.deepEqual([merge(b).state, b.state], ['merged', 'removed'], String(b.error));
    assert.deepEqual([read(pc.home, 'one.txt'), read(pc.home, 'two.txt')], ['1', '2']);
    assert.deepEqual([existsSync(one.dir), existsSync(two.dir)], [false, false]);
    assert.ok(git(pc.source, 'rev-parse', one.branch));
    // 답을 잃고 다시 물어도 같다
    assert.equal(merge(await pc.gather(one.id)).state, 'merged');
  });

  test('충돌하면 되돌리고 파일을 알린다. Moda가 직접 합친 뒤 확인하면 합침이 되고 사본을 치운다', async () => {
    const pc = await Desk.ready();
    const one = await pc.part();
    const two = await pc.part();
    put(one.dir, 'a.txt', '첫째\n');
    put(two.dir, 'a.txt', '둘째\n');
    assert.equal(merge(await pc.gather(one.id)).state, 'merged');
    const hit = await pc.gather(two.id);
    assert.deepEqual(merge(hit), { state: 'conflict', files: ['a.txt'] });
    assert.equal(hit.state, 'ready');
    assert.equal(read(pc.home, 'a.txt'), '첫째\n');
    assert.equal(git(pc.home, 'status', '--porcelain'), '');
    assert.deepEqual(merge(await pc.gather(two.id, true)).state, 'conflict', '확인만 하면 그대로');
    assert.throws(() => git(pc.home, 'merge', two.branch));
    put(pc.home, 'a.txt', '둘 다\n');
    git(pc.home, 'commit', '-qam', '풀기');
    const done = await pc.gather(two.id, true);
    assert.deepEqual([merge(done).state, done.state], ['merged', 'removed']);
    assert.equal(read(pc.home, 'a.txt'), '둘 다\n');
  });

  test('합치다 앱이 꺼졌으면 되돌린 뒤 다시 합친다. 사람이 합치던 것은 건드리지 않는다', async () => {
    const pc = await Desk.ready();
    const one = await pc.part();
    const two = await pc.part();
    put(one.dir, 'a.txt', '첫째\n');
    put(two.dir, 'a.txt', '둘째\n');
    await pc.gather(one.id);
    await pc.gather(two.id);
    assert.throws(() => git(pc.home, 'merge', two.branch));
    const left = await pc.gather(two.id);
    assert.equal(merge(left).state, 'failed');
    assert.match(String(left.error), /합치다 만 것/);
    const file = join(pc.base, 'home', 'workspaces.json');
    const book = JSON.parse(readFileSync(file, 'utf8'));
    for (const w of book.workspaces) if (w.id === pc.main) w.merging = two.id;
    writeFileSync(file, JSON.stringify(book));
    pc.open();
    assert.equal(merge(await pc.gather(two.id)).state, 'conflict');
    assert.equal(git(pc.home, 'status', '--porcelain'), '');
  });

  test('바뀐 것이 없으면 치우고, 비밀 파일이 남았으면 합치되 사본을 남긴다. 확인만 하면 합치지 않는다', async () => {
    const pc = await Desk.ready();
    const idle = await pc.part();
    const none = await pc.gather(idle.id);
    assert.deepEqual([merge(none).state, none.state], ['none', 'removed']);
    const secret = await pc.part();
    put(secret.dir, 'ok.txt', '1');
    put(secret.dir, '.env', 'KEY=1');
    const kept = await pc.gather(secret.id, true);
    assert.deepEqual([merge(kept).state, kept.state], ['left', 'ready']);
    assert.equal(existsSync(join(pc.home, 'ok.txt')), false);
    const done = await pc.gather(secret.id);
    assert.deepEqual([merge(done).state, done.state], ['merged', 'ready']);
    assert.equal(existsSync(join(secret.dir, '.env')), true);
    assert.equal(git(pc.home, 'ls-files', '.env'), '');
  });

  test('고르지 않은 사본은 남은 변경을 브랜치에 커밋하고 폴더만 치운다. 두 번 불러도 같다 (O4b)', async () => {
    const pc = await Desk.ready();
    const one = await pc.part();
    put(one.dir, 'new.txt', '후보\n');
    put(one.dir, 'node_modules/x/index.js', '1');
    const done = await pc.close(one.id);
    assert.deepEqual([merge(done).state, done.state], ['passed', 'removed']);
    assert.equal(existsSync(one.dir), false);
    assert.equal(git(pc.source, 'show', `${one.branch}:new.txt`), '후보');
    assert.equal(existsSync(join(pc.home, 'new.txt')), false, '세션의 사본에는 합치지 않는다');
    assert.equal(merge(await pc.close(one.id)).state, 'passed');
  });

  test('비밀 파일이 남은 사본은 저장소가 무시하는 것이어도 지우지 않는다 (O4b)', async () => {
    const pc = await Desk.ready();
    const seen = await pc.part();
    put(seen.dir, '.env', 'KEY=1');
    const left = await pc.close(seen.id);
    assert.deepEqual([merge(left).state, left.state], ['left', 'ready']);
    const hidden = await pc.part();
    put(hidden.dir, '.gitignore', 'node_modules/\n.env\nkeep/\n');
    put(hidden.dir, 'keep/.env', 'KEY=1');
    const kept = await pc.close(hidden.id);
    assert.deepEqual([merge(kept).state, kept.state], ['left', 'ready']);
    assert.equal(existsSync(join(hidden.dir, 'keep/.env')), true);
  });
});
