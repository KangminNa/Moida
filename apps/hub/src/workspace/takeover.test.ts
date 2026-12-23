import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { FileUndo } from '../files/file-undo';
import { Protocol } from '../protocol';
import { Workspaces } from './workspaces';

// 세션 이어받기의 코드 (O5c 2026-12-23, docs/팀.md 8장): 두 사람의 저장소와 그 사이의 원격(bare)으로, 올린 것만 받아 새 브랜치에서 시작한다

// biome-ignore lint/suspicious/noExplicitAny: 앱의 답을 읽는 테스트 (모양은 Protocol과 assert가 본다)
type Json = Record<string, any>;

const REPO = 'github.com/team/pay';
const root = realpathSync(mkdtempSync(join(tmpdir(), 'moida-take-')));
after(() => rmSync(root, { recursive: true, force: true }));
const remote = join(root, 'pay.git');

const git = (cwd: string, ...args: string[]): string =>
  execFileSync(
    'git',
    ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args],
    { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
  ).trim();

/** 한 사람의 컴퓨터: 원격을 받아 둔 폴더와 앱 */
class Pc {
  readonly base = mkdtempSync(join(root, 'pc-'));
  readonly dir = join(this.base, 'code', 'pay');
  readonly spaces = new Workspaces(
    join(this.base, 'home'),
    new FileUndo(join(this.base, 'undo')),
    () => {},
    join(this.base, 'Moida'),
  );

  constructor(url = `git@${REPO.replace('/', ':')}.git`) {
    mkdirSync(join(this.base, 'code'), { recursive: true });
    git(this.base, 'clone', '-q', remote, this.dir);
    // 받기는 옆의 bare에서, 주소로 보이는 것은 진짜 저장소 이름
    git(this.dir, 'config', 'remote.origin.pushurl', url);
    this.spaces.folders(false, [
      {
        id: randomUUID(),
        hand: 'files',
        target: join(this.base, 'code'),
        mode: 'write',
        localOff: false,
      },
    ]);
  }

  commit(file: string): string {
    writeFileSync(join(this.dir, file), file);
    git(this.dir, 'add', '.');
    git(this.dir, 'commit', '-qm', file);
    return git(this.dir, 'rev-parse', 'HEAD');
  }

  push(branch: string): void {
    git(this.dir, 'push', '-q', remote, `HEAD:refs/heads/${branch}`);
    git(this.dir, 'update-ref', `refs/remotes/origin/${branch}`, 'HEAD');
  }

  async send(type: string, data: Json): Promise<Json> {
    const id = randomUUID();
    assert.deepEqual(Protocol.problems('down', { type, id, data }), []);
    let got: Json | null = null;
    await this.spaces.handle({ type, id, data }, (kind, answer) => {
      got = Protocol.up(kind, answer).data;
    });
    assert.ok(got, '답이 왔다');
    return got;
  }

  look(ask: Json, path = this.dir): Promise<Json> {
    return this.send('repo.look', { path, base: null, ...ask });
  }

  take(over: Json = {}): Promise<Json> {
    const ask = { workspaceId: randomUUID(), source: this.dir, from: 'feat/pay' };
    const branch = `moida/1223-${randomUUID().slice(0, 4)}`;
    return this.send('workspace.make', { ...ask, branch, fetch: true, repo: REPO, ...over });
  }
}

describe('이어받기', () => {
  let minsu: Pc;
  let mine: Pc;
  let shipped: string;

  before(() => {
    mkdirSync(remote);
    git(remote, 'init', '-q', '--bare', '-b', 'main');
    const seed = join(root, 'seed');
    mkdirSync(seed);
    git(seed, 'init', '-q', '-b', 'main');
    writeFileSync(join(seed, 'a.txt'), '하나');
    git(seed, 'add', '.');
    git(seed, 'commit', '-qm', '처음');
    git(seed, 'push', '-q', remote, 'main');
    minsu = new Pc();
    mine = new Pc(`https://사용자:비밀@github.com/Team/Pay.git`);
    git(minsu.dir, 'switch', '-qc', 'feat/pay');
    shipped = minsu.commit('b.txt');
    minsu.push('feat/pay');
  });

  test('올리지 않은 커밋과 커밋하지 않은 파일은 수만 답한다', async () => {
    const all = { remote: REPO, branch: 'feat/pay', pushed: true, ahead: 0 };
    const done = await minsu.look({ ship: { branch: null } });
    assert.deepEqual([done.ship, done.changed], [all, 0]);
    minsu.commit('비밀-커밋.txt');
    writeFileSync(join(minsu.dir, '비밀-파일.txt'), '아직');
    const some = await minsu.look({ ship: { branch: 'feat/pay' } });
    assert.deepEqual([some.ship, some.changed], [{ ...all, ahead: 1 }, 1]);
    assert.ok(!JSON.stringify(some).includes('비밀'));
    const none = await minsu.look({ ship: { branch: '없는-브랜치' } });
    assert.deepEqual(none.ship, { ...all, branch: '없는-브랜치', pushed: false });
  });

  test('같은 저장소인지: 대소문자 · 주소의 모양 · 자격은 보지 않는다', async () => {
    const same = await mine.look({ repo: REPO, brief: true });
    assert.deepEqual([same.same, same.branch, same.changed], [true, null, 0]);
    assert.equal((await mine.look({ repo: 'github.com/team/other', brief: true })).same, false);
    assert.ok(!JSON.stringify(await mine.look({ ship: { branch: null } })).includes('비밀'));
    const out = await mine.look({ repo: REPO, brief: true }, root);
    assert.deepEqual([out.reason, out.same], ['not_granted', undefined]);
  });

  test('올린 커밋을 받아 새 브랜치로 시작한다. 내 폴더 · 원격의 브랜치는 그대로', async () => {
    const before = git(mine.dir, 'status', '--porcelain', '-b');
    const made = await mine.take();
    assert.deepEqual([made.state, made.base], ['ready', shipped], made.error);
    assert.ok(existsSync(join(made.path, 'b.txt')));
    assert.ok(!existsSync(join(made.path, '비밀-커밋.txt')), '올리지 않은 것은 없다');
    assert.match(git(made.path, 'branch', '--show-current'), /^moida\/1223-/);
    assert.equal(git(mine.dir, 'status', '--porcelain', '-b'), before);
    assert.equal(git(mine.dir, 'branch', '--list', 'feat/pay'), '', '남의 이름의 브랜치는 없다');
    assert.equal(git(remote, 'rev-parse', 'feat/pay'), shipped);
    // 그 뒤 더 올린 것도 다시 받아 온다
    minsu.push('feat/pay');
    const again = await mine.take();
    assert.ok(existsSync(join(again.path, '비밀-커밋.txt')));
  });

  test('다른 저장소 · 원격에 없는 브랜치 · 이상한 이름은 까닭과 함께 만들지 않는다', async () => {
    const tries = [
      [{ repo: 'github.com/team/other' }, /다른 저장소의 폴더예요/],
      [{ from: 'feat/none' }, /원격에 없는 브랜치예요: feat\/none/],
      [{ from: '--upload-pack=x' }, /쓸 수 없는 브랜치 이름/],
    ] as const;
    for (const [over, why] of tries) {
      const got = await mine.take(over);
      assert.equal(got.state, 'failed');
      assert.match(got.error, why);
    }
    // 저장소를 모르면 견주지 않고 받는다
    assert.equal((await mine.take({ repo: null })).state, 'ready');
  });
});
