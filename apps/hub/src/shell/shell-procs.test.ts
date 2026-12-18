import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { FilePaths } from '../files/file-paths';
import { HandError, type VerbContext } from '../hands';
import { Permits, type ScriptScope } from '../permits';
import { SecretMask } from '../secret-mask';
import { ShellHand } from './shell-hand';
import { ShellProcs } from './shell-procs';

// 오래 도는 명령 (H3b): 띄우기 · 들여다보기(이어 읽기) · 끄기 · 개수 한도 · 권한

const NODE = process.execPath;
const LOOP = "let n = 0; setInterval(() => console.log('tick ' + n++ + ' hunter2hunter2'), 30);";

function setup() {
  const base = mkdtempSync(join(tmpdir(), 'hub-procs-'));
  const root = join(base, 'repo');
  mkdirSync(root);
  const permits = new Permits(false, [
    {
      id: '0193e000-0000-7000-8000-0000000000e1',
      hand: 'shell',
      target: root,
      mode: 'write',
      localOff: false,
    },
  ]);
  const scope: ScriptScope = { hands: ['shell'], folders: [root] };
  const ctx: VerbContext = {
    scriptId: 's',
    signal: new AbortController().signal,
    site: () => true,
    allows: (t, m = 'read', hand = 'shell') => permits.deny(scope, hand, t, m) === null,
    ask: async () => false,
  };
  const mask = new SecretMask({ MY_SECRET: 'hunter2hunter2' });
  const changes: number[] = [];
  const procs = new ShellProcs(mask, 2);
  procs.onChange(() => changes.push(procs.list().length));
  const hand = new ShellHand(new FilePaths(base), mask, procs);
  const call = (verb: string, args: Record<string, unknown>) =>
    hand.verbs[verb]?.run(args, ctx) as Promise<Record<string, unknown>>;
  return { base, root, procs, call, changes };
}

const code = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e) => (e instanceof HandError ? e.code : `throw:${(e as Error).message}`),
  );
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('start로 띄우고 peek로 이어 읽고 stop으로 끈다', async () => {
  const { root, procs, call, changes } = setup();
  const started = await call('start', { argv: [NODE, '-e', LOOP], cwd: root, name: '개발 서버' });
  const procId = started.procId as string;
  assert.match(procId, /^p[0-9a-f]{12}$/);
  assert.deepEqual(
    procs.list().map((p) => p.name),
    ['개발 서버'],
  );
  await wait(250);
  const first = await call('peek', { proc_id: procId });
  assert.equal(first.running, true);
  assert.match(String(first.out), /tick 0/);
  assert.ok(!String(first.out).includes('hunter2hunter2'), '비밀은 가린다');
  await wait(150);
  const next = await call('peek', { proc_id: procId, since: first.next });
  assert.ok(!String(next.out).includes('tick 0 '), '이어 읽기는 새 출력만');
  await call('stop', { proc_id: procId });
  await wait(300);
  const ended = await call('peek', { proc_id: procId });
  assert.equal(ended.running, false);
  assert.deepEqual(procs.list(), []);
  assert.deepEqual(changes.at(-1), 0);
});

test('한도를 넘으면 proc_limit, 없는 명령은 no_proc, 권한 밖은 out_of_scope', async () => {
  const { base, root, procs, call } = setup();
  await call('start', { argv: [NODE, '-e', LOOP], cwd: root });
  await call('start', { argv: [NODE, '-e', LOOP], cwd: root });
  assert.equal(await code(call('start', { argv: [NODE, '-e', LOOP], cwd: root })), 'proc_limit');
  assert.equal(await code(call('peek', { proc_id: 'p000000000000' })), 'no_proc');
  assert.equal(await code(call('start', { argv: [NODE, '-e', LOOP], cwd: base })), 'out_of_scope');
  assert.equal(await code(call('start', { argv: ['sudo', 'ls'], cwd: root })), 'secure');
  procs.stopAll();
  await wait(300);
  assert.deepEqual(procs.list(), []);
});
