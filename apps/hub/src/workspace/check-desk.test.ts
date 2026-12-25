import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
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
import { CheckCommand } from './check-command';
import { Workspaces } from './workspaces';

// 후보마다 같은 테스트 (O4c, docs/허브.md 5u): 실제 git 저장소에서 실제 프로세스를 돌린다

type Data = Record<string, unknown>;

const root = realpathSync(mkdtempSync(join(tmpdir(), 'moida-check-')));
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

async function until(ok: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 200; i += 1) {
    if (ok()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`${what}이(가) 되지 않았다`);
}

/** 저장소 하나 · 사본 하나를 둔 앱 */
class Desk {
  readonly base = mkdtempSync(join(root, 'pc-'));
  readonly source = join(this.base, 'app');
  readonly id = randomUUID();
  readonly said: Data[] = [];
  dir = '';
  spaces = this.open();

  static async ready(files: Readonly<Record<string, string>> = {}): Promise<Desk> {
    const pc = new Desk();
    mkdirSync(pc.source, { recursive: true });
    git(pc.source, 'init', '-q', '-b', 'main');
    git(pc.source, 'config', 'commit.gpgsign', 'false');
    put(pc.source, 'a.txt', '하나\n');
    put(pc.source, '.gitignore', 'node_modules/\n');
    for (const [path, text] of Object.entries(files)) put(pc.source, path, text);
    git(pc.source, 'add', '.');
    git(pc.source, 'commit', '-qm', '처음');
    pc.dir = await pc.copy(pc.id);
    return pc;
  }

  async copy(workspaceId: string): Promise<string> {
    const branch = `moida/1223-${workspaceId.slice(-6)}`;
    const ask = { workspaceId, source: this.source, branch, from: null };
    await this.send('workspace.make', ask);
    return this.said.at(-1)?.path as string;
  }

  open(shell = true): Workspaces {
    const undo = new FileUndo(join(this.base, 'undo'));
    const at = [join(this.base, 'home'), undo, () => {}, join(this.base, 'Moida'), 0] as const;
    this.spaces = new Workspaces(...at);
    this.grant(shell);
    return this.spaces;
  }

  grant(shell: boolean, paused = false): void {
    const one = { target: this.source, mode: 'write', localOff: false } as const;
    this.spaces.folders(paused, [
      { ...one, id: randomUUID(), hand: 'files' },
      ...(shell ? [{ ...one, id: randomUUID(), hand: 'shell' } as const] : []),
    ]);
  }

  send(type: string, data: Data): Promise<void> {
    const id = randomUUID();
    assert.deepEqual(Protocol.problems('down', { type, id, data }), []);
    return this.spaces.handle({ type, id, data }, (kind, answer) => {
      assert.deepEqual(Protocol.problems('up', { type: kind, id, data: answer }), []);
      this.said.push(answer);
    });
  }

  /** 테스트를 맡긴다. 결과는 end로 */
  async check(script: string, more: Data = {}): Promise<string> {
    const checkId = randomUUID();
    put(this.base, `${checkId}.cjs`, script);
    const test = [process.execPath, join(this.base, `${checkId}.cjs`)];
    await this.send('workspace.check', {
      checkId,
      workspaceId: this.id,
      prepare: null,
      test,
      ...more,
    });
    return checkId;
  }

  states(checkId: string): unknown[] {
    return this.said.filter((d) => d.checkId === checkId).map((d) => d.state);
  }

  async end(checkId: string): Promise<Data> {
    const over = ['passed', 'failed', 'broken', 'stopped'];
    const last = () => this.said.filter((d) => d.checkId === checkId).at(-1);
    await until(() => over.includes(String(last()?.state)), '테스트 끝');
    return last() as Data;
  }
}

describe('후보마다 같은 테스트', () => {
  test('남은 변경을 커밋하고 돌린다: 종료 코드 0이면 통과, 아니면 실패와 출력의 끝', async () => {
    const pc = await Desk.ready();
    put(pc.dir, 'b.txt', '새 파일');
    const one = await pc.check("console.log('다 됐어요')");
    const passed = await pc.end(one);
    assert.deepEqual(pc.states(one), ['waiting', 'testing', 'passed']);
    assert.equal(passed.exit, 0);
    assert.equal(passed.tail, '다 됐어요');
    assert.equal(passed.commit, git(pc.dir, 'rev-parse', 'HEAD'));
    assert.equal(git(pc.dir, 'log', '-1', '--format=%s'), '테스트 전');
    assert.ok((passed.ms as number) >= 0);

    const key = `ghp_${'a'.repeat(36)}`;
    const two = await pc.check(
      `console.log('x'.repeat(9000)); console.error('\\u001b[31m${key}\\u001b[0m 1개 실패'); process.exit(3)`,
    );
    const failed = await pc.end(two);
    assert.equal(failed.state, 'failed');
    assert.equal(failed.exit, 3);
    assert.equal((failed.tail as string).length <= 4000, true);
    assert.match(failed.tail as string, /\[비밀 \w{4}\] 1개 실패$/);
  });

  test('테스트가 남긴 것만 되돌리고 내용은 이 컴퓨터에 남긴다. 무시하는 폴더는 그대로 둔다', async () => {
    const pc = await Desk.ready();
    const id = await pc.check(`const fs = require('fs');
      fs.writeFileSync('a.txt', '테스트가 고침'); fs.writeFileSync('out.log', '남김');
      fs.mkdirSync('node_modules'); fs.writeFileSync('node_modules/x', '1');`);
    assert.equal((await pc.end(id)).state, 'passed');
    assert.equal(git(pc.dir, 'status', '--porcelain'), '');
    assert.equal(readFileSync(join(pc.dir, 'a.txt'), 'utf8'), '하나\n');
    assert.equal(existsSync(join(pc.dir, 'node_modules/x')), true);
    assert.ok(readdirSync(join(pc.base, 'undo')).length > 0);
  });

  test('준비가 실패하면 테스트하지 않고 돌리지 못함. 없는 프로그램 · 막는 명령도', async () => {
    const pc = await Desk.ready();
    put(pc.base, 'no.cjs', "console.log('설치 실패'); process.exit(1)");
    const one = await pc.check('', { prepare: [process.execPath, join(pc.base, 'no.cjs')] });
    const broken = await pc.end(one);
    assert.deepEqual(pc.states(one), ['waiting', 'preparing', 'broken']);
    assert.equal(broken.tail, '설치 실패');
    assert.equal(broken.error, '준비가 실패했어요 (1)');
    const two = await pc.end(await pc.check('', { test: ['moida-no-such-program'] }));
    assert.match(two.error as string, /프로그램을 찾지 못했어요/);
    for (const test of [['sudo', 'make'], ['rm', '-rf', '.'], ['bash', '-c', 'make'], []])
      assert.match((await pc.end(await pc.check('', { test }))).error as string, /돌리지 않는/);
  });

  test('셸 권한이 없거나 비밀 파일이 남았으면 돌리지 않는다', async () => {
    const pc = await Desk.ready();
    pc.grant(false);
    assert.match((await pc.end(await pc.check(''))).error as string, /셸 쓰기 권한/);
    pc.grant(true);
    put(pc.dir, '.env', 'KEY=1');
    assert.match((await pc.end(await pc.check(''))).error as string, /비밀 파일이 있어요: \.env/);
    assert.equal(readFileSync(join(pc.dir, '.env'), 'utf8'), 'KEY=1');
  });

  test('고치거나 지운 테스트 파일만 센다', async () => {
    const pc = await Desk.ready({
      'src/a.test.ts': '1',
      'tests/b.py': '1',
      'src/c.spec.js': '1',
      'src/latest.ts': '1',
    });
    put(pc.dir, 'src/a.test.ts', '2');
    rmSync(join(pc.dir, 'tests/b.py'));
    put(pc.dir, 'src/latest.ts', '2');
    put(pc.dir, 'src/new.test.ts', '새로 더함');
    assert.equal((await pc.end(await pc.check(''))).testFiles, 2);
  });

  test('한 번에 하나씩 차례로. 멈추면 자식까지 끄고 되돌리며, 기다리던 것도 멈춘다', async () => {
    const pc = await Desk.ready();
    const beat = join(pc.base, 'beat');
    const child = `setInterval(() => require('fs').writeFileSync(${JSON.stringify(beat)}, String(Date.now())), 20)`;
    const one = await pc.check(`require('fs').writeFileSync('left.txt', '1');
      require('child_process').spawn(process.execPath, ['-e', ${JSON.stringify(child)}], { stdio: 'inherit' });
      setInterval(() => {}, 1000);`);
    const two = await pc.check('');
    await until(() => existsSync(beat), '자식이 뜨기');
    assert.deepEqual(pc.states(two), ['waiting']);
    await pc.send('check.stop', { checkIds: [one, two] });
    assert.equal((await pc.end(one)).state, 'stopped');
    assert.equal((await pc.end(two)).state, 'stopped');
    assert.equal(existsSync(join(pc.dir, 'left.txt')), false);
    const last = readFileSync(beat, 'utf8');
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(readFileSync(beat, 'utf8'), last, '자식도 꺼졌다');
  });

  test('고르지 않아 치울 때 돌던 테스트를 먼저 멈춘다', async () => {
    const pc = await Desk.ready();
    const id = await pc.check(
      "require('fs').writeFileSync('left.txt', '1'); setInterval(() => {}, 1000)",
    );
    await until(() => existsSync(join(pc.dir, 'left.txt')), '테스트 시작');
    await pc.send('workspace.close', { workspaceId: pc.id });
    assert.equal((await pc.end(id)).state, 'stopped');
    assert.deepEqual(pc.said.at(-1)?.merge, { state: 'passed', files: [] });
    assert.equal(existsSync(pc.dir), false);
    const [branch] = git(pc.source, 'branch', '--list', 'moida/*', '--format=%(refname)').split(
      '\n',
    );
    assert.equal(git(pc.source, 'ls-tree', '--name-only', String(branch), 'left.txt'), '');
  });

  test('앱이 꺼졌다 켜지면 남긴 것을 되돌리고, 다시 받은 테스트를 처음부터 돌린다', async () => {
    const pc = await Desk.ready();
    const id = await pc.check(
      "require('fs').writeFileSync('left.txt', '1'); setInterval(() => {}, 1000)",
    );
    await until(() => existsSync(join(pc.dir, 'left.txt')), '테스트 시작');
    pc.spaces.quit();
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(pc.states(id), ['waiting', 'testing'], '꺼질 때는 답하지 않는다');
    pc.open();
    await until(() => !existsSync(join(pc.dir, 'left.txt')), '되돌리기');
    const again = { checkId: id, workspaceId: pc.id, prepare: null };
    await pc.send('workspace.check', { ...again, test: [process.execPath, '--version'] });
    assert.equal((await pc.end(id)).state, 'passed');
    const seen = pc.states(id).length;
    await pc.send('workspace.check', { ...again, test: [process.execPath, '--version'] });
    assert.equal(pc.states(id).length, seen + 1, '끝난 것을 다시 물으면 결과만');
    assert.equal(pc.states(id).at(-1), 'passed');
  });

  test('시간이 지나면 끈다', async () => {
    const pc = await Desk.ready();
    const argv = [process.execPath, '-e', 'setInterval(() => {}, 1000)'];
    const end = await new CheckCommand(argv, pc.dir, 200).run();
    assert.equal(end.why, 'timeout');
    assert.equal(end.code, null);
  });
});
