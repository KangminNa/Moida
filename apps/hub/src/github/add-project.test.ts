import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import type { HubStatus } from '../hub-status';
import { FolderGrant } from '../setup/folder-grant';
import { Git } from '../workspace/git';
import { AddProject, type GithubView } from './add-project';
import { CodeHome } from './code-home';
import { GhCli } from './gh-cli';
import { GhLogin } from './gh-login';
import { RepoClone } from './repo-clone';
import { ReposHere } from './repos-here';
import { type WebAddView, WebConsent } from './web-consent';

// 프로젝트 추가: 테스트용 gh(실제 gh 2.108의 화면을 그대로 낸다)와 이 컴퓨터의 저장소로 로그인 · 목록 · 받기를 본다

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.invalid', ...args], {
    cwd,
    stdio: 'pipe',
  });
const repo = (name: string, more: object = {}) => ({
  ...{ full_name: name, private: true, description: '설명', pushed_at: '2026-12-30T01:00:00Z' },
  ...more,
});

interface Over {
  readonly login?: string;
  readonly out?: boolean;
  readonly answer?: { status: number; body: Record<string, unknown> };
  readonly grants?: boolean;
  readonly installed?: boolean;
  readonly pick?: string | null;
  readonly waitMs?: number;
}

function make(t: TestContext, over: Over = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'moida-add-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const hub = join(dir, 'hub');
  const code = join(dir, 'code');
  mkdirSync(hub);
  const from = join(dir, 'from');
  mkdirSync(from);
  git(from, 'init', '-q', '-b', 'main');
  writeFileSync(join(from, 'a.txt'), 'a');
  git(from, 'add', '.');
  git(from, 'commit', '-qm', 'a');
  const file = join(dir, 'gh.cjs');
  const seen = join(dir, 'seen');
  const signed = join(dir, 'signed');
  if (!over.out) writeFileSync(signed, '');
  writeFileSync(
    file,
    `const fs = require('fs'), args = process.argv.slice(2);
    fs.appendFileSync(${JSON.stringify(seen)}, args.join(' ') + '|' + (process.env.GH_TOKEN ?? '') + '\\n');
    const say = (code) => console.error('\\n! First copy your one-time code: ' + code + '\\nOpen this URL to continue in your web browser: https://github.com/login/device');
    if (args[0] === 'auth' && args[1] === 'login') { ${over.login ?? `say('7F3K-92QD'); setTimeout(() => { fs.writeFileSync(${JSON.stringify(signed)}, ''); }, 150);`} }
    else if (args[0] === 'api') {
      if (!fs.existsSync(${JSON.stringify(signed)})) { console.error('To get started with GitHub CLI, please run:  gh auth login'); process.exit(4); }
      console.log(${JSON.stringify(JSON.stringify([repo('my-team/shop-web'), repo('me/notes', { private: false, description: null })]))});
    }`,
  );
  chmodSync(file, 0o700);
  let installed = over.installed ?? true;
  const gh = new GhCli(
    hub,
    () =>
      installed
        ? { file, bin: process.execPath, args: (a) => [file, ...a], pathFor: (p) => p ?? '' }
        : null,
    async () => {
      installed = true;
      return null;
    },
  );
  const safe = new Git(hub);
  const views: GithubView[] = [];
  const asked: unknown[] = [];
  let grants: { id: string; hand: string; target: string; mode: string }[] = [];
  const status = () => ({ connected: true, grants }) as unknown as HubStatus;
  const clone = new RepoClone(safe, gh, 'file:http');
  let source = pathToFileURL(from).href;
  const asks: WebAddView[] = [];
  let calls = 0;
  const consent = new WebConsent(join(hub, 'hub-web-add.json'), {
    show: (v) => asks.push(v),
    call: () => {
      calls += 1;
    },
    waitMs: over.waitMs,
  });
  const add = new AddProject({
    consent,
    gh,
    login: new GhLogin(gh, 10_000),
    clone: { run: (r, to, on, stop) => clone.run({ ...r, url: source }, to, on, stop) },
    here: new ReposHere(safe),
    home: new CodeHome(join(hub, 'code-home.json'), dir),
    status,
    grant: new FolderGrant({
      status,
      give: (hand, target) => {
        if (over.grants !== false)
          grants = [...grants, { id: `${hand}${grants.length}`, hand, target, mode: 'write' }];
      },
      waitMs: 50,
    }),
    server: {
      rest: async (method, path, body) => {
        asked.push([method, path, body]);
        return over.answer ?? { status: 200, body: { created: true } };
      },
    },
    pick: async () => over.pick ?? null,
    show: (view) => views.push(view),
  });
  return {
    ...{ add, views, asked, dir, code, from, signed },
    grants: () => grants.map((g) => [g.hand, g.target]),
    calls: () => (existsSync(seen) ? readFileSync(seen, 'utf8').trim().split('\n') : []),
    from_: (url: string) => {
      source = url;
    },
    get: (name = 'my-team/shop-web', as: string | null = null) =>
      add.press({ do: 'get', repo: name, as }),
    now: () => add.view(),
    /** 웹에서 누른 것 */
    web: (repo = 'my-team/shop-web', as: string | null = null) =>
      add.press({ do: 'get', repo, as }, true),
    webAsk: () => asks.at(-1) as WebAddView,
    windows: () => calls,
  };
}

test('로그인: 코드를 보이고, 승인되면 git도 이 로그인을 쓰게 하고 목록을 읽는다', async (t) => {
  process.env.GH_TOKEN = 'should_not_be_used';
  t.after(() => delete process.env.GH_TOKEN);
  const m = make(t, { out: true, installed: false });
  await m.add.press({ do: 'look' });
  assert.equal(m.now().account.state, 'out');
  await m.add.press({ do: 'login' });
  const states = m.views.map((v) => v.account.state);
  for (const state of ['installing', 'waiting', 'in'] as const) assert.ok(states.includes(state));
  assert.ok(m.views.some((v) => v.account.code === '7F3K-92QD'));
  const { account, repos, loading } = m.now();
  assert.deepEqual([account.state, account.code, loading], ['in', null, false]);
  assert.deepEqual(
    repos.map((r) => [r.name, r.closed, r.about, r.here]),
    [
      ['my-team/shop-web', true, '설명', null],
      ['me/notes', false, '', null],
    ],
  );
  const calls = m.calls();
  assert.ok(calls.some((c) => c.startsWith('auth setup-git --hostname github.com')));
  // 다른 곳에서 준 토큰은 쓰지 않고, 토큰을 꺼내는 명령은 부르지 않는다
  assert.ok(calls.every((c) => c.endsWith('|') && !/auth token|-t\b/.test(c)));
});

test('로그인을 멈추거나 실패하면 다시 누를 수 있게 돌아온다', async (t) => {
  const m = make(t, { out: true, login: "say('AAAA-BBBB'); setTimeout(() => {}, 60000);" });
  const going = m.add.press({ do: 'login' });
  while (!m.now().account.code) await new Promise((r) => setTimeout(r, 20));
  await m.add.press({ do: 'cancelLogin' });
  await going;
  assert.deepEqual(m.now().account, { state: 'out', code: null, error: null });
  const n = make(t, { out: true, login: 'process.exit(1)' });
  await n.add.press({ do: 'login' });
  assert.match(n.now().account.error ?? '', /로그인 코드를 받지 못했어요/);
});

test('받기: 폴더를 만들어 받고, 파일 · 명령 실행을 허용하고, 서버에 등록한다', async (t) => {
  const m = make(t);
  await m.add.press({ do: 'look' });
  await m.get();
  const to = join(m.code, 'shop-web');
  const { get, home, repos } = m.now();
  assert.deepEqual(
    [get?.step, get?.folder, get?.note, get?.percent, home],
    ['done', to, null, 100, '~/code'],
  );
  assert.ok(existsSync(join(to, 'a.txt')));
  assert.deepEqual(m.grants(), [
    ['files', to],
    ['shell', to],
  ]);
  assert.deepEqual(m.asked, [
    ['POST', '/api/p/code-github/app/repos', { repo: 'my-team/shop-web' }],
  ]);
  assert.equal(repos[0]?.here, to);
  const steps = new Set(m.views.map((v) => v.get?.step));
  for (const step of ['check', 'receive', 'allow', 'register', 'done'] as const)
    assert.ok(steps.has(step), step);
  // 받은 저장소에는 토큰이 아니라 gh를 부르는 설정만 남는다
  const config = readFileSync(join(to, '.git/config'), 'utf8');
  assert.match(config, /auth git-credential/);
  // 이미 있는 폴더 열기: 다시 허용하지 않는다
  await m.add.press({ do: 'clear' });
  await m.add.press({ do: 'open', folder: to });
  assert.deepEqual([m.now().get?.step, m.now().get?.own], ['done', true]);
  assert.equal(m.grants().length, 2);
});

test('같은 이름의 폴더가 있으면 건드리지 않고 다른 이름을 권한다', async (t) => {
  const m = make(t);
  mkdirSync(join(m.code, 'shop-web'), { recursive: true });
  writeFileSync(join(m.code, 'shop-web', 'mine'), '내 것');
  await m.get();
  const { get } = m.now();
  assert.deepEqual([get?.step, get?.free], ['failed', 'shop-web-2']);
  assert.ok(existsSync(join(m.code, 'shop-web', 'mine')));
  await m.get('my-team/shop-web', 'shop-web-2');
  assert.equal(m.now().get?.folder, join(m.code, 'shop-web-2'));
});

test('권한이 없거나 없는 저장소면 까닭을 알리고 만든 폴더를 지운다', async (t) => {
  const m = make(t);
  m.from_(pathToFileURL(join(m.dir, 'nowhere')).href);
  await m.get();
  const { get } = m.now();
  assert.equal(get?.step, 'failed');
  assert.match(get?.error ?? '', /찾지 못했거나 볼 권한이 없어요/);
  assert.deepEqual([readdirSync(m.code), m.grants(), m.asked], [[], [], []]);
});

test('취소하면 받던 것을 끄고 만든 폴더를 지운다', async (t) => {
  const m = make(t);
  // 받기만 하고 답하지 않는 서버
  let came = 0;
  const slow = createServer(() => {
    came += 1;
  });
  await new Promise<void>((resolve) => slow.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    slow.closeAllConnections();
    slow.close();
  });
  m.from_(`http://127.0.0.1:${(slow.address() as AddressInfo).port}/a.git`);
  const going = m.get();
  while (came === 0) await new Promise((r) => setTimeout(r, 20));
  assert.equal(m.now().get?.step, 'check');
  assert.deepEqual(readdirSync(m.code), ['shop-web']);
  // 받는 동안 또 누른 것은 버린다
  await m.get('me/notes');
  assert.equal(m.now().get?.name, 'my-team/shop-web');
  await m.add.press({ do: 'cancel' });
  await going;
  assert.deepEqual([m.now().get, readdirSync(m.code), m.grants()], [null, [], []]);
});

test('팀원의 앱 · 서버에 GitHub가 없을 때도 이 컴퓨터에서는 쓴다', async (t) => {
  const cases = [
    [{ status: 403, body: { scope: 'owner' } }, /관리자가 더할 수 있어요/],
    [{ status: 422, body: { reason: 'code_credential' } }, /GitHub를 연결해 주세요/],
    [{ status: 404, body: {} }, /서버를 업데이트/],
  ] as const;
  for (const [answer, note] of cases) {
    const m = make(t, { answer });
    await m.get();
    assert.equal(m.now().get?.step, 'done');
    assert.match(m.now().get?.note ?? '', note);
  }
});

test('받은 뒤 허용하지 못하면 폴더는 남기고 알린다', async (t) => {
  const m = make(t, { grants: false });
  await m.get();
  assert.match(m.now().get?.error ?? '', /허용하지 못했어요/);
  assert.ok(existsSync(join(m.code, 'shop-web', 'a.txt')));
});

test('화면이 말한 폴더는 앱이 찾아 둔 것만 연다. 고른 폴더는 GitHub 저장소가 아니면 등록하지 않는다', async (t) => {
  const m = make(t);
  await m.add.press({ do: 'open', folder: '/etc' });
  assert.equal(m.now().get, null);
  const n = make(t, { pick: m.from });
  await n.add.press({ do: 'folder' });
  assert.deepEqual([n.now().get?.step, n.now().get?.name], ['done', 'from']);
  assert.deepEqual([n.grants()[0], n.asked], [['files', m.from], []]);
});

const until = async (ok: () => boolean) => {
  for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(ok());
};

test('웹에서 고른 저장소: 처음 한 번 이 컴퓨터에서 허용해야 받고, 다음부터 묻지 않는다', async (t) => {
  const m = make(t);
  const going = m.web();
  await until(() => m.webAsk().ask !== null);
  assert.deepEqual(m.webAsk().ask, {
    kind: 'get',
    name: 'my-team/shop-web',
    to: '~/code/shop-web',
  });
  assert.deepEqual([m.now().get?.step, m.windows()], ['ask', 1]);
  // 허용하기 전에는 폴더도 권한도 없다
  assert.deepEqual([existsSync(m.code), m.grants(), m.asked], [false, [], []]);
  await m.add.press({ do: 'answer', ok: true });
  await going;
  assert.deepEqual([m.now().get?.step, m.webAsk()], ['done', { on: true, ask: null }]);
  await m.add.press({ do: 'clear' });
  await m.web('my-team/shop-web', 'again');
  assert.deepEqual([m.now().get?.folder, m.windows()], [join(m.code, 'again'), 1]);
  // 끄면 다시 묻는다
  await m.add.press({ do: 'clear' });
  await m.add.press({ do: 'askAgain' });
  const third = m.web('my-team/shop-web', 'third');
  await until(() => m.webAsk().ask !== null);
  await m.add.press({ do: 'cancel' });
  await third;
  assert.deepEqual([m.now().get, m.webAsk()], [null, { on: false, ask: null }]);
  assert.ok(!existsSync(join(m.code, 'third')));
});

test('웹에서 고른 저장소: 거절하거나 답이 없으면 받지 않고, 다음에 다시 묻는다', async (t) => {
  const m = make(t, { waitMs: 60 });
  await m.web();
  assert.match(m.now().get?.error ?? '', /허용하지 않아 멈췄어요/);
  const going = m.web();
  await until(() => m.webAsk().ask !== null);
  await m.add.press({ do: 'answer', ok: false });
  await going;
  assert.match(m.now().get?.error ?? '', /거절했어요/);
  assert.deepEqual([existsSync(m.code), m.grants(), m.webAsk().on], [false, [], false]);
  // 앱에서 직접 고르면 묻지 않는다
  await m.get();
  assert.deepEqual([m.now().get?.step, m.windows()], ['done', 2]);
});

test('웹에서 여는 폴더: 아직 허용하지 않은 폴더면 새로 받기를 허용했어도 그때마다 묻는다', async (t) => {
  const m = make(t);
  const mine = join(m.code, 'shop-web');
  mkdirSync(m.code);
  git(m.dir, 'clone', '-q', m.from, mine);
  git(mine, 'remote', 'set-url', 'origin', 'https://github.com/my-team/shop-web.git');
  await m.add.press({ do: 'look' });
  const first = m.web('me/notes');
  await until(() => m.webAsk().ask !== null);
  await m.add.press({ do: 'answer', ok: true });
  await first;
  await m.add.press({ do: 'clear' });
  const before = m.grants().length;
  const going = m.add.press({ do: 'open', folder: mine }, true);
  await until(() => m.webAsk().ask !== null);
  assert.deepEqual(m.webAsk().ask, { kind: 'open', name: 'shop-web', to: mine });
  assert.equal(m.grants().length, before);
  await m.add.press({ do: 'answer', ok: true });
  await going;
  assert.deepEqual([m.now().get?.step, m.grants().length], ['done', before + 2]);
  // 이미 허용한 폴더는 바로
  await m.add.press({ do: 'clear' });
  await m.add.press({ do: 'open', folder: mine }, true);
  assert.equal(m.now().get?.step, 'done');
});
