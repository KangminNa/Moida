import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { FilePaths } from '../files/file-paths';
import { type ConfirmQuestion, HandError, Hands, type VerbContext } from '../hands';
import { NO_L2 } from '../l2';
import { type Mode, Permits, type ScriptScope } from '../permits';
import type { ScriptSpec, StepSpec } from '../script';
import { ScriptRun } from '../script-run';
import { SecretMask } from '../secret-mask';
import { StepLabel } from '../step-label';
import { ShellHand } from './shell-hand';
import { ShellPolicy } from './shell-policy';

// 셸 손: argv만 · 읽기 목록 · 위험한 명령의 확인 · 막는 명령 · 출력 가리기 · 종료 코드 · 시간 (H3).
// 돌리는 프로그램은 이 시험을 돌리는 node 하나 (process.execPath)

const NODE = process.execPath;

function setup(mode: Mode = 'write') {
  const base = mkdtempSync(join(tmpdir(), 'hub-shell-'));
  const root = join(base, 'repo');
  mkdirSync(root);
  const permits = new Permits(false, [
    {
      id: '0193e000-0000-7000-8000-0000000000e1',
      hand: 'shell',
      target: root,
      mode,
      localOff: false,
    },
  ]);
  const scope: ScriptScope = { hands: ['shell'], folders: [root] };
  const ctx: VerbContext = {
    signal: new AbortController().signal,
    allows: (t, m = 'read', hand = 'shell') => permits.deny(scope, hand, t, m) === null,
    ask: async () => false,
  };
  const hand = new ShellHand(new FilePaths(base), new SecretMask({ MY_SECRET: 'hunter2hunter2' }));
  const run = (args: Record<string, unknown>) =>
    hand.verbs.run?.run({ cwd: root, ...args }, ctx) as Promise<Record<string, unknown>>;
  return { base, root, hand, run, permits };
}

const failOf = async (p: Promise<unknown>): Promise<HandError> =>
  p.then(
    () => assert.fail('실패해야 해요'),
    (e: unknown) => {
      assert.ok(e instanceof HandError, String(e));
      return e;
    },
  );

test('ShellPolicy: 읽기 목록 · 위험 · 막음', () => {
  const read = (argv: string[]) => ShellPolicy.readOnly(argv);
  assert.equal(read(['git', 'status']), true);
  assert.equal(read(['git', 'log', '--oneline']), true);
  assert.equal(
    read(['git', '-c', 'core.fsmonitor=x', 'status']),
    false,
    'git -c는 다른 명령을 부른다',
  );
  assert.equal(read(['git', 'diff', '--output=/tmp/x']), false);
  assert.equal(read(['git', 'commit']), false);
  assert.equal(read(['rg', 'todo']), true);
  assert.equal(read(['rg', '--pre', 'sh', 'x']), false);
  assert.equal(read(['node', '--version']), true);
  assert.equal(read(['./tool', '--version']), false, 'PATH의 프로그램만');
  const risky = (argv: string[]) => ShellPolicy.risky(argv);
  assert.equal(risky(['rm', '-rf', 'x']), true);
  assert.equal(risky(['git', 'push']), true);
  assert.equal(risky(['git', 'reset', '--hard']), true);
  assert.equal(risky(['bash', '-c', 'echo hi']), true);
  assert.equal(risky(['powershell.exe', '-Command', 'x']), true);
  assert.equal(risky(['pnpm', 'publish']), true);
  assert.equal(risky(['git', 'commit', '-m', 'x']), false);
  assert.equal(risky(['npm', 'install']), false);
  assert.equal(ShellPolicy.blocked(['/usr/bin/sudo', 'ls']), true);
  assert.equal(ShellPolicy.line(['git', 'commit', '-m', '한 줄 글']), 'git commit -m "한 줄 글"');
});

test('run: 종료 코드 · 출력 · stdin, 비밀은 가린다', async () => {
  const { root, run } = setup();
  writeFileSync(
    join(root, 'echo.js'),
    'process.stdin.pipe(process.stdout); console.error("err hunter2hunter2")',
  );
  const done = await run({ argv: [NODE, 'echo.js'], stdin: '입력 그대로' });
  assert.equal(done.exit, 0);
  assert.equal(done.out, '입력 그대로');
  assert.equal(String(done.err).trim(), 'err ***');
  const failed = await failOf(
    run({ argv: [NODE, '-e', 'console.log("before"); process.exit(3)'] }),
  );
  assert.equal(failed.code, 'exit_nonzero');
  assert.deepEqual(
    [(failed.output as { exit: number }).exit, (failed.output as { out: string }).out],
    [3, 'before\n'],
  );
  const slow = await failOf(run({ argv: [NODE, '-e', 'setTimeout(() => {}, 5000)'], timeout: 1 }));
  assert.equal(slow.code, 'timeout');
  assert.equal((await failOf(run({ argv: ['no-such-program-moida'] }))).code, 'no_hand');
  assert.equal((await failOf(run({ argv: ['sudo', 'ls'] }))).code, 'secure');
  assert.equal(
    (await failOf(run({ argv: 'git status' }))).code,
    'not_found',
    '글 한 줄은 받지 않는다',
  );
  assert.equal(
    (await failOf(run({ argv: [NODE, '--version'], cwd: tmpdir() }))).code,
    'out_of_scope',
  );
});

function scriptRun(
  steps: StepSpec[],
  permits: Permits,
  root: string,
  base: string,
  confirm: (q: ConfirmQuestion) => boolean,
) {
  const asked: ConfirmQuestion[] = [];
  const events: { kind: string; data: Record<string, unknown> }[] = [];
  const script: ScriptSpec = {
    goal: '명령 돌리기',
    scope: { hands: ['shell'], folders: [root] },
    steps,
    limits: { seconds: 20, retries: 0, l2_turns: 3 },
  };
  const run = new ScriptRun('sh1', script, false, {
    hands: new Hands([new ShellHand(new FilePaths(base))]),
    l2: NO_L2,
    confirm: {
      ask: async (q) => {
        asked.push(q);
        return confirm(q);
      },
    },
    permits: () => permits,
    emit: (kind, data) => events.push({ kind, data: { ...data } }),
    expectMs: 0,
  });
  return { run, asked, events };
}

test('ScriptRun: 위험한 명령은 그 컴퓨터에서 명령 전체를 보고 사람이 누른다. 거절이면 멈춤', async () => {
  const { root, base, permits } = setup();
  const step: StepSpec = {
    kind: 'exact',
    hand: 'shell',
    verb: 'run',
    args: { argv: [NODE, '-e', 'console.log("ok")'], cwd: root },
    expect: { text: 'ok', event: 'exit0' },
  };
  const no = scriptRun([step], permits, root, base, () => false);
  assert.equal(await no.run.run(), 'stopped');
  assert.match(no.asked[0]?.what ?? '', /^명령 실행: .*node.* -e "console.log\(\\"ok\\"\)"$/);
  const yes = scriptRun([step], permits, root, base, () => true);
  assert.equal(await yes.run.run(), 'done');
  assert.equal(StepLabel.of(step), `${NODE.split('/').at(-1)} 실행`);
  assert.equal(
    StepLabel.of({
      kind: 'exact',
      hand: 'shell',
      verb: 'run',
      args: { argv: ['git', 'push', 'origin'] },
    }),
    'git push 실행',
  );
});

test('ScriptRun: read 권한이면 읽기 목록의 명령만, 그 밖은 no_grant', async () => {
  const { root, base, permits } = setup('read');
  const version: StepSpec = {
    kind: 'exact',
    hand: 'shell',
    verb: 'run',
    args: { argv: ['node', '--version'], cwd: root },
  };
  const ok = scriptRun([version], permits, root, base, () => false);
  assert.equal(await ok.run.run(), 'done');
  const other: StepSpec = {
    kind: 'exact',
    hand: 'shell',
    verb: 'run',
    args: { argv: [NODE, 'x.js'], cwd: root },
  };
  const denied = scriptRun([other], permits, root, base, () => false);
  assert.equal(await denied.run.run(), 'failed');
  assert.equal(denied.events.find((e) => e.kind === 'step.fail')?.data.code, 'no_grant');
});
