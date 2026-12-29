import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, test } from 'node:test';
import type { WorkItem, WorkState } from '../ask/hub-works';
import type { LiveLine } from '../ask/live-line';
import { CodeDesk } from '../code/code-desk';
import { FileUndo } from '../files/file-undo';
import { PcShipTool } from '../local/pc-ship-tool';
import { Git } from '../workspace/git';
import { AppPulls, type RestAnswer } from './app-pulls';
import type { ShipWish } from './ship-run';
import { type ShipPlea, type ShipView, WorkShips } from './work-ships';

// 앱에서 커밋 · 올리기 · PR (docs/허브.md 5d-4장): git 저장소와 그 옆의 원격(bare)에 하고, PR은 테스트용 서버가 받는다

const root = realpathSync(mkdtempSync(join(tmpdir(), 'moida-pr-')));
after(() => rmSync(root, { recursive: true, force: true }));
process.env.HOME = root;
process.env.XDG_CONFIG_HOME = root;

const BRANCH = 'moida/1229-ab12';
type Json = Record<string, unknown>;

class Pc {
  readonly base = mkdtempSync(join(root, 'pc-')).replace(/\\/g, '/');
  readonly dir = `${this.base}/앱`;
  readonly remote = `${this.base}/app.git`;
  readonly chatId = randomUUID();
  readonly taskId = randomUUID();
  readonly views: ShipView[] = [];
  /** 서버에 온 것 */
  readonly calls: { method: string; path: string; body: Json }[] = [];
  readonly pulls: Json[] = [];
  refuse: RestAnswer | 'offline' | null = null;
  host = 'github.com';
  state: WorkState = 'done';
  rivals = false;
  now = 1_000_000;
  private ended: (() => void)[] = [];
  private readonly desk = new CodeDesk(
    new Git(join(this.base, 'home')),
    new FileUndo(join(this.base, 'undo')),
    (path) => path.startsWith(this.base),
  );
  readonly ships = new WorkShips({
    git: async (dir, ask) => {
      const got = await this.desk.ship(dir, ask);
      const ship = (got.value as { ship?: { repo: unknown } } | null)?.ship;
      if (ship?.repo) ship.repo = { host: this.host, name: 'me/app' };
      return got;
    },
    pulls: new AppPulls({ rest: (method, path, body) => this.rest(method, path, body as Json) }),
    seen: () => null,
    work: async () => this.item,
    settled: async () => {
      while (this.state === 'working') await new Promise<void>((done) => this.ended.push(done));
      return this.item;
    },
    show: (view) => this.views.push(view),
    now: () => this.now,
  });

  constructor(branch = BRANCH) {
    mkdirSync(this.dir, { recursive: true });
    this.run(this.base, 'init', '-q', '--bare', '-b', 'main', this.remote);
    this.git('init', '-q', '-b', 'main');
    this.git('config', 'user.name', 't');
    this.git('config', 'user.email', 't@example.com');
    this.git('config', 'commit.gpgsign', 'false');
    this.write('a.txt', '하나\n');
    this.git('add', '-A');
    this.git('commit', '-qm', '처음');
    this.git('remote', 'add', 'origin', this.remote);
    this.git('push', '-q', 'origin', 'main');
    if (branch !== 'main') this.git('switch', '-qc', branch);
  }

  get item(): WorkItem {
    const place = { dir: this.dir, copy: null, branch: null };
    const rest = { title: '환불', from: 'app', ask: null, progress: null, doing: '' } as const;
    const { chatId, state, rivals } = this;
    return { ...rest, chatId, state, rivals, place, kind: 'code', queued: false, at: '' };
  }

  get view(): ShipView {
    return this.views.at(-1) as ShipView;
  }

  git(...args: string[]): string {
    return this.run(this.dir, ...args);
  }

  write(path: string, text: string): void {
    mkdirSync(dirname(join(this.dir, path)), { recursive: true });
    writeFileSync(join(this.dir, path), text);
  }

  /** 원격 브랜치의 커밋 제목들 (main 위에 쌓인 것) */
  get sent(): string[] {
    if (this.git('ls-remote', 'origin', BRANCH) === '') return [];
    const out = this.run(this.remote, 'log', '--format=%s', `main..${BRANCH}`);
    return out.split('\n').filter(Boolean);
  }

  files(ref = 'HEAD'): string[] {
    const out = this.git('-c', 'core.quotepath=off', 'show', '--format=', '--name-only', ref);
    return out.split('\n').filter(Boolean).sort();
  }

  go(over: Partial<ShipWish> = {}): Promise<void> {
    const wish = {
      act: 'pr',
      files: ['a.txt', 'b.txt'],
      except: [],
      title: '0원 환불',
      body: '설명',
    };
    return this.ships.go(this.chatId, { ...wish, follow: false, ...over } as ShipWish);
  }

  live(state: string): void {
    this.ships.heard({ taskId: this.taskId, chatId: this.chatId, state } as LiveLine);
  }

  /** Moda가 일하는 동안 사람이 말하고 */
  turn(text: string, redirect = false): void {
    this.state = 'working';
    this.live('work');
    this.ships.said(this.chatId, text, redirect);
  }

  async end(state: WorkState = 'done'): Promise<void> {
    this.live('done');
    await new Promise((done) => setTimeout(done, 20));
    this.state = state;
    for (const done of this.ended.splice(0)) done();
    for (let i = 0; i < 300 && (i < 5 || this.view.busy); i++)
      await new Promise((done) => setTimeout(done, 10));
  }

  plea(over: Partial<ShipPlea> = {}) {
    const plea = {
      act: 'pr',
      title: 'Moda의 제목',
      body: '한 일',
      except: [],
      follow: null,
    } as const;
    return this.ships.plea(this.taskId, { ...plea, ...over });
  }

  private run(cwd: string, ...args: string[]): string {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  }

  private async rest(method: string, path: string, body: Json): Promise<RestAnswer> {
    this.calls.push({ method, path, body });
    if (this.refuse === 'offline') throw new Error('fetch failed');
    if (this.refuse) return this.refuse;
    if (method === 'PATCH') {
      const pull = this.pulls.find((p) => path.endsWith(String(p.id))) as Json;
      pull.follow = { on: body.follow, attempt: 0, status: null, failed: [] };
      return { status: 200, body: pull };
    }
    if (method === 'POST' && this.pulls.length === 0)
      this.pulls.push({
        id: randomUUID(),
        number: 184,
        url: 'https://github.com/me/app/pull/184',
        title: body.title,
        status: 'open',
        ci: 'pending',
        follow: { on: body.follow, attempt: 0, status: null, failed: [] },
      });
    return { status: 200, body: { pull: this.pulls[0] ?? null, base: 'main' } };
  }
}

const steps = (view: ShipView) => view.steps.map((s) => `${s.act} ${s.state}`);

describe('버튼으로', () => {
  test('고른 파일을 커밋하고 올리고 PR을 연다. 또 눌러도 하나씩이다', async () => {
    const pc = new Pc();
    pc.write('a.txt', '고침\n');
    pc.write('b.txt', '새것\n');
    pc.write('c.txt', '고르지 않은 것\n');
    pc.write('.env', 'KEY=1\n');
    await pc.ships.look(pc.chatId);
    assert.deepEqual(
      pc.view.files.map((f) => [f.path, f.secret]),
      [
        ['.env', true],
        ['a.txt', false],
        ['b.txt', false],
        ['c.txt', false],
      ],
    );
    await pc.go();
    assert.deepEqual(steps(pc.view), ['commit ok', 'push ok', 'pr ok']);
    assert.deepEqual(pc.files(), ['a.txt', 'b.txt']);
    assert.deepEqual(pc.sent, ['0원 환불']);
    assert.deepEqual([pc.view.pull?.number, pc.view.pull?.base], [184, 'main']);
    assert.deepEqual(
      pc.view.files.map((f) => f.path),
      ['.env', 'c.txt'],
    );
    await pc.go();
    assert.deepEqual([pc.sent.length, pc.pulls.length, pc.view.error], [1, 1, null]);
  });

  test('비밀 파일은 이름을 보내도 커밋하지 않는다', async () => {
    const pc = new Pc();
    pc.write('.env', 'KEY=1\n');
    await pc.ships.look(pc.chatId);
    await pc.go({ files: ['.env'] });
    assert.equal(pc.view.error, '커밋할 것이 없어요');
    assert.equal(pc.git('status', '--porcelain'), '?? .env');
  });

  test('올리다 멈추면 다시 눌러 올리기부터 한다', async () => {
    const pc = new Pc();
    pc.write('a.txt', '고침\n');
    await pc.ships.look(pc.chatId);
    renameSync(pc.remote, `${pc.remote}.off`);
    await pc.go();
    assert.deepEqual(steps(pc.view), ['commit ok', 'push fail']);
    assert.ok(pc.view.error);
    renameSync(`${pc.remote}.off`, pc.remote);
    await pc.go();
    assert.deepEqual(steps(pc.view), ['commit ok', 'push ok', 'pr ok']);
    assert.deepEqual([pc.sent, pc.view.error], [['0원 환불'], null]);
  });

  test('PR에서 서버가 끊기면 다시 눌러 PR부터 한다', async () => {
    const pc = new Pc();
    pc.write('a.txt', '고침\n');
    await pc.ships.look(pc.chatId);
    pc.refuse = 'offline';
    await pc.go();
    assert.deepEqual(steps(pc.view), ['commit ok', 'push ok', 'pr fail']);
    pc.refuse = null;
    await pc.go();
    assert.deepEqual([steps(pc.view).at(-1), pc.sent.length], ['pr ok', 1]);
  });

  test('토큰이 없거나 팀원의 앱이면 올리고 GitHub의 PR 쓰기 주소를 준다', async () => {
    for (const refuse of [
      { status: 422, body: { code: 'rule_violation', reason: 'code_credential', message: '없음' } },
      { status: 403, body: { code: 'forbidden', message: '관리자만' } },
      { status: 404, body: {} },
    ]) {
      const pc = new Pc();
      pc.write('a.txt', '고침\n');
      await pc.ships.look(pc.chatId);
      pc.refuse = refuse;
      await pc.go({ title: '제목 & 둘' });
      assert.deepEqual(steps(pc.view), ['commit ok', 'push ok', 'pr hand']);
      assert.equal(pc.view.error, null);
      const url = new URL(pc.view.open ?? '');
      assert.equal(url.origin + url.pathname, `https://github.com/me/app/compare/main...${BRANCH}`);
      assert.equal(url.searchParams.get('title'), '제목 & 둘');
    }
  });

  test('GitHub가 아니면 올리기까지, main에서는 올리지 않는다', async () => {
    const lab = new Pc();
    lab.host = 'gitlab.com';
    lab.write('a.txt', '고침\n');
    await lab.ships.look(lab.chatId);
    await lab.go();
    assert.deepEqual(steps(lab.view), ['commit ok', 'push ok', 'pr hand']);
    assert.deepEqual([lab.calls.length, lab.view.open], [0, null]);

    const main = new Pc('main');
    const before = main.git('rev-parse', 'origin/main');
    main.write('a.txt', '고침\n');
    await main.ships.look(main.chatId);
    await main.go();
    assert.match(main.view.error ?? '', /기본 브랜치에는 올리지 않아요/);
    assert.equal(main.git('ls-remote', 'origin', 'main').split('\t')[0], before);
  });

  test('Moda가 일하는 중이면 하지 않는다', async () => {
    const pc = new Pc();
    pc.write('a.txt', '고침\n');
    pc.state = 'working';
    await pc.ships.look(pc.chatId);
    await pc.go();
    assert.match(pc.view.error ?? '', /일하는 중/);
    assert.deepEqual([pc.view.steps.length, pc.view.busy], [0, false]);
  });

  test('이미 열린 PR은 스위치대로 이어 고치기를 맞춘다', async () => {
    const pc = new Pc();
    pc.write('a.txt', '고침\n');
    await pc.ships.look(pc.chatId);
    await pc.go();
    pc.write('a.txt', '또 고침\n');
    await pc.go({ title: '둘째', follow: true });
    assert.deepEqual([pc.sent.length, pc.pulls.length, pc.view.pull?.follow.on], [2, 1, true]);
    await pc.ships.follow(pc.chatId, false);
    assert.equal(pc.view.pull?.follow.on, false);
  });
});

describe('말로', () => {
  test('시킨 말이 있으면 차례가 끝난 뒤에 한다', async () => {
    const pc = new Pc();
    await pc.ships.look(pc.chatId);
    pc.turn('0원이면 API를 부르지 않게 고치고 PR 열어줘');
    pc.write('a.txt', '고침\n');
    pc.write('test/a.test.ts', '테스트\n');
    assert.deepEqual(await pc.plea(), { will: 'pr', follow: null });
    assert.deepEqual([pc.sent.length, pc.view.steps.length, pc.view.plan], [0, 0, 'pr']);
    await pc.end();
    assert.deepEqual([pc.sent, pc.pulls.length], [['Moda의 제목'], 1]);
    assert.deepEqual([pc.view.plan, pc.view.draft], [null, null]);
    // 그 말은 거기까지다: 다음 차례에 또 불러도 칸만 채운다
    pc.state = 'working';
    pc.write('a.txt', '또\n');
    assert.deepEqual(await pc.plea(), { will: null, follow: null });
    await pc.end();
    assert.equal(pc.sent.length, 1);
  });

  test('시키지 않은 말이면 칸만 채운다', async () => {
    const pc = new Pc();
    await pc.ships.look(pc.chatId);
    pc.turn('README에 적힌 대로 고쳐줘');
    pc.write('a.txt', '고침\n');
    assert.deepEqual(await pc.plea({ follow: true }), { will: null, follow: null });
    await pc.end();
    assert.deepEqual([pc.sent.length, pc.calls.length], [0, 0]);
    const { draft } = pc.view;
    assert.deepEqual([draft?.title, draft?.body, draft?.follow], ['Moda의 제목', '한 일', false]);
  });

  test('시킨 데까지만: 커밋만 해 달라고 했으면 PR을 청해도 칸만', async () => {
    const pc = new Pc();
    pc.turn('테스트 파일은 빼고 커밋만 해줘');
    pc.write('a.txt', '고침\n');
    pc.write('test/a.test.ts', '테스트\n');
    assert.deepEqual(await pc.plea(), { will: null, follow: null });
    const lost = await pc.plea({ act: 'commit', except: ['tests/'] });
    assert.match('refused' in lost ? lost.refused : '', /tests\//);
    assert.deepEqual(await pc.plea({ act: 'commit', except: ['test/'] }), {
      will: 'commit',
      follow: null,
    });
    await pc.ships.look(pc.chatId);
    await pc.end();
    assert.deepEqual([pc.files(), pc.calls.length], [['a.txt'], 0]);
    assert.equal(pc.git('ls-remote', 'origin', BRANCH), '');
  });

  test('일하는 중에 하지 말라고 하면 하지 않는다', async () => {
    const pc = new Pc();
    await pc.ships.look(pc.chatId);
    pc.turn('고치고 PR 열어줘');
    pc.write('a.txt', '고침\n');
    await pc.plea();
    pc.ships.said(pc.chatId, '아니 PR은 열지 마', false);
    await pc.end();
    assert.equal(pc.sent.length, 0);
    assert.deepEqual(await pc.plea(), { will: null, follow: null });
  });

  test('일하는 중에 덧붙인 다른 말은 앞에 시킨 것을 지우지 않고, 바꾸기는 지운다', async () => {
    const pc = new Pc();
    await pc.ships.look(pc.chatId);
    pc.turn('고치고 PR 열어줘');
    pc.ships.said(pc.chatId, '변수 이름은 짧게', false);
    pc.write('a.txt', '고침\n');
    assert.deepEqual(await pc.plea(), { will: 'pr', follow: null });
    pc.ships.said(pc.chatId, '그거 말고 이 파일 설명해줘', true);
    await pc.end();
    assert.equal(pc.sent.length, 0);
  });

  test('일이 실패하거나 답을 기다리면 하지 않고 알린다', async () => {
    const pc = new Pc();
    await pc.ships.look(pc.chatId);
    pc.turn('고치고 PR 열어줘');
    pc.write('a.txt', '고침\n');
    await pc.plea();
    await pc.end('failed');
    assert.deepEqual([pc.sent.length, pc.view.busy], [0, false]);
    assert.match(pc.view.error ?? '', /다 끝나지 않아/);
  });

  test('이어 고치기: 말했을 때만 켜고, 열린 PR이면 바로 바꾼다', async () => {
    const pc = new Pc();
    await pc.ships.look(pc.chatId);
    pc.turn('PR 열어줘');
    pc.write('a.txt', '고침\n');
    assert.deepEqual(await pc.plea({ follow: true }), { will: 'pr', follow: null });
    await pc.end();
    assert.equal(pc.view.pull?.follow.on, false);
    pc.turn('CI 실패하면 알아서 고쳐줘');
    assert.deepEqual(await pc.plea({ act: null, follow: true }), { will: null, follow: true });
    assert.equal(pc.view.pull?.follow.on, true);
    await pc.end();
  });

  test('후보로 하는 일 · 모르는 일에서는 거절한다', async () => {
    const pc = new Pc();
    pc.turn('PR 열어줘');
    pc.rivals = true;
    assert.ok('refused' in (await pc.plea()));
    assert.ok('refused' in (await pc.ships.plea(randomUUID(), {} as ShipPlea)));
  });
});

test('도구: 하지 않은 것을 했다고 하지 않게 답하고, 틀린 입력은 거절한다', async () => {
  const pc = new Pc();
  const tool = new PcShipTool(pc.ships);
  pc.turn('고치고 PR 열어줘');
  pc.write('a.txt', '고침\n');
  const got = (await tool.call(pc.taskId, { act: 'pr', title: '제목', follow: true })) as Json;
  assert.equal(got.will, 'pr');
  assert.match(String(got.note), /이 차례가 끝나면.*아직 한 것이 아니니.*켜지 않았다/s);
  for (const bad of [
    {},
    { act: 'merge', title: '제목' },
    { act: 'pr' },
    { act: 'pr', title: '두\n줄' },
    { act: 'pr', title: '제목', except: 'a.txt' },
    { act: 'pr', title: '제목', follow: 'yes' },
  ])
    await assert.rejects(tool.call(pc.taskId, bad), { code: 'invalid_input' });
});
