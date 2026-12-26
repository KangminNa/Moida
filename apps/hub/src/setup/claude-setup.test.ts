import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { OwnClaudeView } from '../own-claude';
import type { FoundCli } from '../runner-cli';
import { ClaudeSetup, type ClaudeSetupNeeds, type ClaudeSetupView } from './claude-setup';
import { readStep } from './setup-step';

// 처음 준비의 차례: 설치 → 로그인 → 확인. 실제 명령은 claude-token-login.test.ts · setup-smoke.test.ts가 본다

/** 무엇을 물어도 {"loggedIn": …}으로 답하는 명령 */
const cli = (loggedIn = false): FoundCli => ({
  file: '/x/claude',
  bin: process.execPath,
  args: (args) => [
    '-e',
    `console.log(${JSON.stringify(args[0])} === 'auth' ? '{"loggedIn":${loggedIn}}' : '2.1.358 (Claude Code)')`,
  ],
  pathFor: (path) => path ?? '',
});

function make(over: Partial<ClaudeSetupNeeds> = {}) {
  let own: OwnClaudeView = { on: false, error: null };
  const views: ClaudeSetupView[] = [];
  const changed: string[] = [];
  const setup = new ClaudeSetup({
    own: {
      useClaude: (token) => {
        own = token === 'bad' ? { ...own, error: '모양' } : { on: token !== null, error: null };
        return own;
      },
      claudeView: () => own,
      claudeEnv: () => ({}),
    },
    show: (v) => views.push(v),
    changed: (usable, installed) => changed.push(`${usable}:${installed}`),
    find: () => cli(),
    windowed: false,
    answers: () => Promise.resolve(true),
    ...over,
  });
  const last = () => views.at(-1) as ClaudeSetupView;
  return { setup, views, changed, last };
}

test('없으면 설치하고 이어서 로그인한다. 방금 설치했다고 알려 러너를 다시 띄우게 한다', async () => {
  let there = false;
  const t = make({
    find: () => (there ? cli() : null),
    install: async () => {
      there = true;
      return null;
    },
    login: { run: async () => ({ token: 'token', error: null }), code: never, openWindow: never },
  });
  await t.setup.open();
  assert.equal(t.last().cli, 'missing');
  await t.setup.step({ do: 'login' });
  assert.ok(t.views.some((v) => v.cli === 'installing'));
  assert.deepEqual([t.last().cli, t.last().version], ['ready', '2.1.358']);
  assert.deepEqual(
    t.changed,
    ['false:false', 'false:true', 'true:false'],
    '로그인 전의 claude는 쓰지 않는다',
  );
});

test('설치하지 못했거나 설치하고도 없으면 까닭을 보인다', async () => {
  const failed = make({ find: () => null, install: async () => '인터넷' });
  await failed.setup.step({ do: 'login' });
  assert.deepEqual([failed.last().cli, failed.last().installError], ['missing', '인터넷']);
  const lost = make({ find: () => null, install: async () => null });
  await lost.setup.step({ do: 'login' });
  assert.match(lost.last().installError ?? '', /찾지 못했어요/);
});

test('이미 로그인된 claude는 바로 쓴다', async () => {
  const t = make({ find: () => cli(true) });
  await t.setup.open();
  assert.deepEqual(t.changed, ['true:false']);
});

test('로그인하면 토큰을 저장하고 실제로 답하는지 본다. 화면에는 토큰이 가지 않는다', async () => {
  const typed: string[] = [];
  let approve = (_token: string) => {};
  const t = make({
    login: {
      run: async (_cli, onUrl) => {
        onUrl('https://claude.ai/oauth/authorize?x=1');
        return { token: await new Promise<string>((r) => (approve = r)), error: null };
      },
      code: (code) => typed.push(code),
      openWindow: async () => true,
    },
  });
  await t.setup.open();
  const going = t.setup.step({ do: 'login' });
  assert.equal(t.last().signin?.url, 'https://claude.ai/oauth/authorize?x=1');
  await t.setup.step({ do: 'login' });
  await t.setup.step({ do: 'code', code: 'abcdefgh' });
  approve('secret-token');
  await going;
  assert.deepEqual(typed, ['abcdefgh']);
  assert.deepEqual([t.last().on, t.last().signin, t.last().check], [true, null, 'ok']);
  assert.equal(t.changed.at(-1), 'true:false', '새 로그인으로 빠른 모델도 다시');
  assert.ok(!JSON.stringify(t.views).includes('secret-token'));
});

test('취소하면 로그인 전으로, 답하지 못하면 실패로 보인다', async () => {
  const t = make({
    login: {
      run: (_cli, _url, stop) =>
        new Promise((r) => {
          stop.addEventListener('abort', () => r({ token: null, error: null }));
        }),
      code: () => {},
      openWindow: async () => true,
    },
    answers: () => Promise.resolve(false),
  });
  await t.setup.open();
  const going = t.setup.step({ do: 'login' });
  await t.setup.step({ do: 'cancel' });
  await going;
  assert.deepEqual([t.last().signin, t.last().error, t.last().on], [null, null, false]);
  await t.setup.use('token');
  assert.equal(t.last().check, 'failed');
});

test('Windows는 터미널 창을 열고 붙여 넣기를 기다린다', async () => {
  const t = make({
    windowed: true,
    login: { run: never, code: never, openWindow: async () => true },
  });
  await t.setup.open();
  await t.setup.step({ do: 'login' });
  assert.deepEqual(t.last().signin, { url: null, window: true });
  await t.setup.use('bad');
  assert.deepEqual(
    [t.last().signin?.window, t.last().error],
    [true, '모양'],
    '틀리면 다시 넣게 둔다',
  );
  await t.setup.use('token');
  assert.deepEqual([t.last().signin, t.last().on], [null, true]);
});

function never(): never {
  throw new Error('부르지 않는다');
}

test('화면이 보낸 것은 정한 모양만 받는다', () => {
  assert.deepEqual(readStep({ do: 'login' }), { do: 'login' });
  assert.deepEqual(readStep({ do: 'code', code: ' abc_DEF-1#st ' }), {
    do: 'code',
    code: 'abc_DEF-1#st',
  });
  assert.deepEqual(readStep({ do: 'login', tool: 'codex' }), { do: 'login', tool: 'codex' });
  for (const bad of [
    { do: 'code', code: 'abcdefgh', tool: 'codex' },
    { do: 'forget' },
    {},
    { do: 'rm' },
    { do: 'install' },
    { do: 'code' },
    { do: 'code', code: 'abcdefgh\rls' },
  ])
    assert.equal(readStep(bad), null);
});
