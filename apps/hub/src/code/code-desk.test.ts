import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { FileUndo } from '../files/file-undo';
import { Protocol } from '../protocol';
import { Git } from '../workspace/git';
import { CodeDesk } from './code-desk';
import type { CodeLook } from './code-look';
import { CodeText } from './code-text';

// 코드 화면 (O3, docs/허브.md 5o): 진짜 git 저장소에서 보고 저장하고 되돌린다

// biome-ignore lint/suspicious/noExplicitAny: 앱의 답을 읽는 테스트 (모양은 Protocol과 assert가 본다)
type Json = Record<string, any>;

const root = realpathSync(mkdtempSync(join(tmpdir(), 'moida-code-')));
after(() => rmSync(root, { recursive: true, force: true }));
const windows = process.platform === 'win32';

class Pc {
  readonly base = mkdtempSync(join(root, 'pc-')).replace(/\\/g, '/');
  readonly dir = `${this.base}/내 코드/앱`;
  readonly undo = new FileUndo(join(this.base, 'undo'));
  readonly desk = new CodeDesk(
    new Git(join(this.base, 'home')),
    this.undo,
    (path) => path === this.granted || path.startsWith(`${this.granted}/`),
  );
  granted = `${this.base}/내 코드`;

  constructor(repo = true) {
    mkdirSync(this.dir, { recursive: true });
    if (!repo) return;
    this.git('init', '-q', '-b', 'main');
    this.git('config', 'core.autocrlf', 'false');
    this.write('a.txt', '하나\n둘\n셋\n');
    this.write('src/한글 이름.ts', 'const a = 1;\n');
    this.write('지울 것.txt', '있다\n');
    this.write('.gitignore', '.env\nout/\n');
    this.commit('처음');
  }

  git(...args: string[]): string {
    const who = [
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@example.com',
      '-c',
      'commit.gpgsign=false',
    ];
    return execFileSync('git', [...who, ...args], {
      cwd: this.dir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  }

  commit(message: string): string {
    this.git('add', '-A');
    this.git('commit', '-qm', message);
    return this.git('rev-parse', 'HEAD');
  }

  write(path: string, text: string | Buffer): void {
    mkdirSync(join(this.dir, path, '..'), { recursive: true });
    writeFileSync(join(this.dir, path), text);
  }

  text(path: string): string {
    return readFileSync(join(this.dir, path), 'utf8');
  }

  async ask(op: string, over: Json = {}): Promise<Json> {
    const none = { path: null, paths: [], since: null, find: null, sha: null, text: null };
    const msg = {
      type: 'code.ask',
      id: randomUUID(),
      data: { op, dir: this.dir, ...none, ...over },
    };
    assert.deepEqual(Protocol.problems('down', msg), []);
    let got: Json | null = null;
    await this.desk.handle(msg, (data) => {
      got = Protocol.up('code.state', data).data;
    });
    assert.equal((got as unknown as Json).re, msg.id);
    return got as unknown as Json;
  }

  async ok(op: string, over: Json = {}): Promise<Json> {
    const { refused, message, value } = await this.ask(op, over);
    assert.equal(refused, null, `${refused} ${message}`);
    return value;
  }

  async no(op: string, over: Json = {}): Promise<string> {
    return (await this.ask(op, over)).refused;
  }
}

const kinds = (value: Json) => Object.fromEntries(value.files.map((f: Json) => [f.path, f.kind]));

describe('코드 화면 (code.ask)', () => {
  test('바뀐 것: 커밋 안 한 것과 시작한 뒤 전부, 줄 수, 한글 경로', async () => {
    const pc = new Pc();
    const since = pc.git('rev-parse', 'HEAD');
    pc.write('b.txt', '새로\n');
    pc.commit('둘째');
    pc.write('a.txt', '하나\n두울\n셋\n넷\n');
    pc.write('src/새 파일.ts', 'x\n');
    pc.write('.env', 'KEY=1');
    rmSync(join(pc.dir, '지울 것.txt'));
    const now = await pc.ok('changes');
    assert.equal(now.branch, 'main');
    assert.deepEqual(kinds(now), {
      'a.txt': 'modified',
      'src/새 파일.ts': 'added',
      '지울 것.txt': 'deleted',
    });
    const a = now.files.find((f: Json) => f.path === 'a.txt');
    assert.deepEqual([a.plus, a.minus], [2, 1]);
    assert.equal(kinds(await pc.ok('changes', { since }))['b.txt'], 'added');
    // 안쪽 폴더에서는 그 아래만
    assert.deepEqual(kinds(await pc.ok('changes', { dir: `${pc.dir}/src` })), {
      '새 파일.ts': 'added',
    });
    const inner = await pc.ok('pair', { dir: `${pc.dir}/src`, path: '한글 이름.ts' });
    assert.equal(inner.before.text, 'const a = 1;\n');
  });

  test('앱 화면이 보는 것 (5d-2장): 바뀐 줄 · 새 파일의 줄 수 · 커밋 · 볼 수 없는 것', async () => {
    const pc = new Pc();
    const since = pc.git('rev-parse', 'HEAD');
    const see = (what: CodeLook['what'], path = '', from: string | null = since) =>
      pc.desk.look(pc.dir, { what, path }, from) as Promise<Json>;
    pc.write('b.txt', '새로\n둘\n');
    pc.commit('둘째');
    pc.write('a.txt', '하나\n두울\n셋\n');
    pc.write('.env', 'KEY=1');
    pc.write('c.txt', '더\n');
    const { value } = await see('changes');
    assert.deepEqual(value.commits, ['둘째']);
    assert.equal(value.files.find((f: Json) => f.path === 'c.txt').plus, 1);
    assert.equal((await see('changes', '', null)).value.commits, null, '사본이 아니면 모른다');
    const lines = async (path: string) =>
      (await see('lines', path)).value.lines.map((l: Json) => [l.kind, l.at, l.text]);
    assert.deepEqual(await lines('a.txt'), [
      ['same', 1, '하나'],
      ['cut', 2, '둘'],
      ['add', 2, '두울'],
      ['same', 3, '셋'],
    ]);
    assert.deepEqual(await lines('c.txt'), [['add', 1, '더']]);
    assert.equal((await see('read', '.env')).value.why, 'secret_file');
    const env = await see('lines', '.env');
    assert.ok(!JSON.stringify(env).includes('KEY'));
    writeFileSync(join(pc.base, '밖.txt'), '비밀');
    const out = (await see('read', '../../밖.txt')).value;
    assert.deepEqual([out.text, out.why], [null, 'not_found']);
    pc.granted = '/없음';
    assert.equal((await see('changes')).refused, 'not_granted');
  });

  test('커밋이 없는 저장소 · 저장소가 아닌 폴더', async () => {
    const pc = new Pc(false);
    assert.equal(await pc.no('changes'), 'not_a_repo');
    pc.git('init', '-q', '-b', 'main');
    pc.write('a.txt', '하나\n');
    pc.git('add', 'a.txt');
    assert.deepEqual(kinds(await pc.ok('changes')), { 'a.txt': 'added' });
  });

  test('앞뒤 내용: 새 파일 · 지운 파일 · 큰 파일 · 글이 아닌 파일', async () => {
    const pc = new Pc();
    pc.write('a.txt', '하나\n');
    pc.write('new.txt', '새\n');
    pc.write('big.txt', 'x'.repeat(CodeText.MAX + 1));
    pc.write('bin', Buffer.from([1, 0, 2]));
    pc.write('euc.txt', Buffer.from([0xb0, 0xa1, 0x0a]));
    rmSync(join(pc.dir, '지울 것.txt'));
    const a = await pc.ok('pair', { path: 'a.txt' });
    assert.deepEqual([a.before.text, a.after.text], ['하나\n둘\n셋\n', '하나\n']);
    const why = async (path: string) => {
      const p = await pc.ok('pair', { path });
      return [p.before.why, p.after.why];
    };
    assert.deepEqual(await why('new.txt'), ['missing', null]);
    assert.deepEqual(await why('지울 것.txt'), [null, 'missing']);
    assert.deepEqual(await why('big.txt'), ['missing', 'too_large']);
    assert.deepEqual(await why('bin'), ['missing', 'not_text']);
    assert.deepEqual(await why('euc.txt'), ['missing', 'not_text']);
  });

  test('비밀 파일은 이름만. 읽기 · 저장 · 되돌리기 모두 막는다', async () => {
    const pc = new Pc();
    pc.write('.env', 'KEY=1');
    const { entries } = await pc.ok('tree', { path: '' });
    assert.deepEqual(
      entries.map((e: Json) => [e.path, e.secret]),
      [
        ['src', false],
        ['.env', true],
        ['.gitignore', false],
        ['a.txt', false],
        ['지울 것.txt', false],
      ],
    );
    assert.deepEqual((await pc.ok('read', { path: '.env' })).file, {
      text: null,
      sha: null,
      why: 'secret_file',
    });
    assert.equal(await pc.no('save', { path: '.env', sha: 'x', text: '' }), 'secret_file');
    assert.equal(await pc.no('discard', { paths: ['.env'] }), 'secret_file');
    // 이름을 바꾼 링크로도 읽지 못한다
    if (!windows) {
      symlinkSync('.env', join(pc.dir, 'env.txt'));
      assert.equal((await pc.ok('read', { path: 'env.txt' })).file.why, 'secret_file');
    }
  });

  test('폴더 밖: 권한 없는 폴더 · .. · 밖을 가리키는 링크 · .git 안', async () => {
    const pc = new Pc();
    writeFileSync(join(pc.base, '밖.txt'), '비밀');
    assert.equal(await pc.no('tree', { dir: pc.base }), 'not_granted');
    assert.equal(await pc.no('tree', { dir: `${pc.dir}/../..` }), 'not_granted');
    assert.equal(await pc.no('tree', { dir: `${pc.dir}/없음` }), 'no_folder');
    const bad = ['../밖.txt', '/etc/passwd', '.git/config', '.GIT/config', 'src//a', './a.txt'];
    for (const path of bad) {
      assert.equal((await pc.ok('read', { path })).file.text, null, path);
      assert.notEqual(await pc.no('save', { path, sha: 'x', text: 'y' }), null, path);
      assert.notEqual(await pc.no('discard', { paths: [path] }), null, path);
    }
    if (windows) return;
    symlinkSync(pc.base, join(pc.dir, 'up'));
    symlinkSync(join(pc.dir, '.git'), join(pc.dir, 'repo'));
    assert.equal((await pc.ok('read', { path: 'up/밖.txt' })).file.why, 'not_file');
    assert.equal(await pc.no('tree', { path: 'up' }), 'not_file');
    assert.equal(await pc.no('tree', { path: 'repo' }), 'not_found');
    // 권한 준 자리에 있어도 밖을 가리키는 폴더 링크는 열지 않는다
    symlinkSync(pc.base, join(pc.granted, '링크'));
    assert.equal(await pc.no('tree', { dir: `${pc.granted}/링크` }), 'not_granted');
    pc.granted = '/다른 곳';
    assert.equal(await pc.no('changes'), 'not_granted');
  });

  test('저장: 본 내용 그대로일 때만. CRLF와 실행 권한이 남는다', async () => {
    const pc = new Pc();
    pc.write('win.sh', '하나\r\n둘\r\n셋\r\n');
    chmodSync(join(pc.dir, 'win.sh'), 0o755);
    const { file } = await pc.ok('read', { path: 'win.sh' });
    const saved = await pc.ok('save', {
      path: 'win.sh',
      sha: file.sha,
      text: '하나\n두울\n새 줄\n셋\n',
    });
    assert.equal(pc.text('win.sh'), '하나\r\n두울\r\n새 줄\r\n셋\r\n');
    assert.equal(saved.file.sha, (await pc.ok('read', { path: 'win.sh' })).file.sha);
    if (!windows) assert.equal(statSync(join(pc.dir, 'win.sh')).mode & 0o777, 0o755);
    // 그사이 Moda가 고쳤으면 덮지 않는다
    pc.write('win.sh', 'Moda가 고침\n');
    assert.equal(
      await pc.no('save', { path: 'win.sh', sha: saved.file.sha, text: '내 것' }),
      'file_changed',
    );
    assert.equal(pc.text('win.sh'), 'Moda가 고침\n');
    rmSync(join(pc.dir, 'win.sh'));
    assert.equal(
      await pc.no('save', { path: 'win.sh', sha: saved.file.sha, text: '내 것' }),
      'file_changed',
    );
    assert.ok(!existsSync(join(pc.dir, 'win.sh')), '지운 파일을 되살리지 않는다');
  });

  test('같은 파일을 둘이 한꺼번에 저장하면 하나만 된다', async () => {
    const pc = new Pc();
    const { file } = await pc.ok('read', { path: 'a.txt' });
    const both = ['첫째\n', '둘째\n'].map((text) =>
      pc.ask('save', { path: 'a.txt', sha: file.sha, text }),
    );
    const refused = (await Promise.all(both)).map((a) => a.refused);
    assert.deepEqual(refused, [null, 'file_changed']);
    assert.equal(pc.text('a.txt'), '첫째\n');
  });

  test('줄바꿈: 섞인 파일은 고친 줄만 바뀐다', () => {
    const was = 'a\r\nb\nc\r\nd\n';
    assert.equal(CodeText.keepBreaks(was, 'a\nb\nc\nd\n'), was);
    assert.equal(CodeText.keepBreaks(was, 'a\nb\nX\nd\n'), 'a\r\nb\nX\nd\n');
    assert.equal(CodeText.keepBreaks(was, 'a\nd\n'), 'a\r\nd\n');
    assert.equal(CodeText.keepBreaks('', 'a\nb'), 'a\nb');
    assert.equal(CodeText.keepBreaks('a', 'a\nb\n'), 'a\nb\n');
  });

  test('되돌리기: 고친 것 · 지운 것 · 새 파일. 먼저 이 컴퓨터에 남긴다', async () => {
    const pc = new Pc();
    pc.write('a.txt', '고침\n');
    pc.git('add', 'a.txt');
    pc.write('src/새 [것]*.ts', '새\n');
    pc.write('src/새 것.ts', '남을 것\n');
    pc.write('담은 것.ts', '담음\n');
    pc.git('add', '담은 것.ts');
    rmSync(join(pc.dir, '지울 것.txt'));
    const paths = ['a.txt', 'src/새 [것]*.ts', '지울 것.txt', '담은 것.ts'];
    await pc.ok('discard', { paths });
    assert.equal(pc.text('a.txt'), '하나\n둘\n셋\n');
    assert.equal(pc.text('지울 것.txt'), '있다\n');
    assert.deepEqual(kinds(await pc.ok('changes')), { 'src/새 것.ts': 'added' });
    const kept = await pc.undo.list();
    assert.equal(kept.length, 3);
    const fresh = kept.find((k) => k.path.endsWith('담은 것.ts'));
    assert.ok(await pc.undo.restore(fresh?.id ?? ''));
    assert.equal(pc.text('담은 것.ts'), '담음\n');
    // 하나라도 할 수 없으면 아무것도 하지 않는다
    pc.write('a.txt', '또 고침\n');
    assert.equal(await pc.no('discard', { paths: ['a.txt', '없는 것.ts'] }), 'not_found');
    assert.equal(pc.text('a.txt'), '또 고침\n');
  });

  test('이름으로 찾기: 무시하는 파일은 빼고, 이름이 맞는 것부터. 저장소가 아니어도', async () => {
    const pc = new Pc();
    pc.write('out/이름.ts', 'x');
    pc.write('이름/z.ts', 'x');
    const paths = async () =>
      (await pc.ok('tree', { find: '이름' })).entries.map((e: Json) => e.path);
    assert.deepEqual(await paths(), ['src/한글 이름.ts', '이름/z.ts']);
    assert.equal((await pc.ok('tree', { find: '이름'.normalize('NFD') })).entries.length, 2);
    const plain = new Pc(false);
    plain.write('안/이름.md', 'x');
    const { entries } = await plain.ok('tree', { find: '이름' });
    assert.deepEqual(entries, [{ path: '안/이름.md', type: 'file', secret: false }]);
  });
});
