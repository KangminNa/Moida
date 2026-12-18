import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { HandError, Hands, NO_CONFIRM, type VerbContext } from '../hands';
import { NO_L2 } from '../l2';
import { type Mode, Permits, type ScriptScope } from '../permits';
import type { ScriptSpec, StepSpec } from '../script';
import { ScriptRun } from '../script-run';
import { SecretMask } from '../secret-mask';
import { StepLabel } from '../step-label';
import { FilePaths } from './file-paths';
import { FileUndo } from './file-undo';
import { FilesHand } from './files-hand';

// 임시 폴더 하나에 권한을 주고 파일 손의 동작 · 막힘을 본다 (H3)

function setup(mode: Mode = 'write') {
  const base = mkdtempSync(join(tmpdir(), 'hub-files-'));
  const root = join(base, 'work');
  const outside = join(base, 'outside');
  mkdirSync(root);
  mkdirSync(outside);
  const undoDir = join(base, 'undo');
  const permits = new Permits(false, [
    {
      id: '0193e000-0000-7000-8000-0000000000f1',
      hand: 'files',
      target: root,
      mode,
      localOff: false,
    },
  ]);
  const scope: ScriptScope = { hands: ['files'], folders: [root] };
  const ctx: VerbContext = {
    scriptId: 'script-test',
    signal: new AbortController().signal,
    site: () => true,
    allows: (t, m = 'read', hand = 'files') => permits.deny(scope, hand, t, m) === null,
    ask: async () => false,
  };
  const hand = new FilesHand(
    new FilePaths(base),
    new FileUndo(undoDir),
    new SecretMask({ GH_TOKEN: 'abcdefgh12345678' }),
  );
  const call = (verb: string, args: Record<string, unknown>) =>
    hand.verbs[verb]?.run(args, ctx) as Promise<Record<string, unknown>>;
  return { base, root, outside, undoDir, hand, call, permits, scope };
}

const code = async (p: Promise<unknown>): Promise<string> =>
  p.then(
    () => 'ok',
    (e: unknown) => (e instanceof HandError ? e.code : `throw ${(e as Error).message}`),
  );

test('읽기: list · stat · read(이어 읽기) · find', async () => {
  const { root, call } = setup();
  mkdirSync(join(root, 'docs'));
  writeFileSync(join(root, 'docs', 'a.md'), '# 제목\n찾을 글 여기\n');
  writeFileSync(join(root, 'b.txt'), '가나다라마바사');
  const list = await call('list', { path: root, depth: 2 });
  assert.deepEqual(
    (list.entries as { path: string }[]).map((e) => e.path),
    ['b.txt', 'docs', 'docs/a.md'],
  );
  assert.deepEqual(await call('stat', { path: join(root, 'nope') }), {
    path: join(root, 'nope'),
    exists: false,
  });
  const first = await call('read', { path: join(root, 'b.txt'), bytes: 4 });
  assert.equal(first.text, '가', '글자 중간에서 자르지 않는다');
  assert.equal(first.next, 3);
  const rest = await call('read', { path: join(root, 'b.txt'), offset: 3 });
  assert.equal(rest.text, '나다라마바사');
  assert.equal(rest.next, undefined);
  const found = await call('find', { path: root, text: '찾을' });
  assert.deepEqual(found.matches, [{ path: 'docs/a.md', line: 2, text: '찾을 글 여기' }]);
  const named = await call('find', { path: root, name: '*.MD' });
  assert.deepEqual(named.matches, [{ path: 'docs/a.md' }]);
});

test('쓰기: create는 있으면 exists, replace는 원래 파일을 undo에 남긴다, move도', async () => {
  const { root, undoDir, call } = setup();
  const file = join(root, 'note.md');
  assert.equal((await call('write', { path: file, text: '하나' })).bytes, 6);
  assert.equal(await code(call('write', { path: file, text: '둘' })), 'exists');
  const replaced = await call('write', { path: file, text: '둘', mode: 'replace' });
  assert.equal(readFileSync(file, 'utf8'), '둘');
  assert.equal(readFileSync(String(replaced.undo), 'utf8'), '하나');
  await call('write', { path: file, text: '+', mode: 'append' });
  assert.equal(readFileSync(file, 'utf8'), '둘+');
  await call('mkdir', { path: join(root, 'a/b') });
  writeFileSync(join(root, 'a/b/old.md'), '옛것');
  const moved = await call('move', { from: file, to: join(root, 'a/b/old.md') });
  assert.equal(readFileSync(join(root, 'a/b/old.md'), 'utf8'), '둘+');
  assert.ok(moved.undo, '덮인 파일도 남긴다');
  assert.equal(readdirSync(undoDir).filter((d) => d !== 'index.jsonl').length, 1, '날짜 폴더 하나');
  assert.equal(await code(call('write', { path: join(root, 'no/x.md'), text: 'x' })), 'not_found');
  assert.equal(new FilesHand().verbs.delete, undefined);
});

test('막힘: 비밀 파일 · 링크로 밖 · 상대 경로 · 권한 밖으로 옮기기 · 글이 아닌 파일', async () => {
  const { root, outside, call } = setup();
  writeFileSync(join(root, '.env'), 'KEY=1');
  writeFileSync(join(root, '.env.example'), 'KEY=');
  writeFileSync(join(outside, 'secret.md'), '밖');
  symlinkSync(outside, join(root, 'link'));
  writeFileSync(join(root, 'bin.dat'), Buffer.from([1, 0, 2, 3]));
  assert.equal(await code(call('read', { path: join(root, '.env') })), 'secure');
  assert.equal(await code(call('read', { path: join(root, '.env.example') })), 'ok');
  assert.equal(await code(call('read', { path: join(root, 'link/secret.md') })), 'out_of_scope');
  assert.equal(await code(call('read', { path: 'work/a.md' })), 'out_of_scope');
  assert.equal(await code(call('read', { path: `${root}/../outside/secret.md` })), 'out_of_scope');
  assert.equal(await code(call('read', { path: join(root, 'bin.dat') })), 'not_text');
  writeFileSync(join(root, 'x.md'), 'x');
  assert.equal(
    await code(call('move', { from: join(root, 'x.md'), to: join(outside, 'x.md') })),
    'out_of_scope',
  );
  const list = await call('list', { path: root });
  assert.ok(
    (list.entries as { path: string; secure?: true }[]).find((e) => e.path === '.env')?.secure,
  );
  for (const p of ['/home/me/.ssh/config', '/a/id_ed25519', '/a/b.pem', '/u/.moida/hub.json'])
    assert.equal(FilePaths.secret(p), true, p);
  assert.equal(FilePaths.secret('/a/id_ed25519.pub'), false);
});

test('읽은 글의 비밀은 가린다', async () => {
  const { root, call } = setup();
  writeFileSync(
    join(root, 'log.txt'),
    'token=abcdefgh12345678 key=ghp_123456789012345678901234567890AB',
  );
  const read = await call('read', { path: join(root, 'log.txt') });
  assert.equal(read.text, 'token=*** key=***');
});

test('ScriptRun: read 권한이면 읽기만, 쓰기는 no_grant로 끝. 단계 이름에는 파일 이름만', async () => {
  const { root, base, permits } = setup('read');
  writeFileSync(join(root, 'a.md'), '본문');
  const steps: StepSpec[] = [
    {
      kind: 'exact',
      hand: 'files',
      verb: 'read',
      args: { path: join(root, 'a.md') },
      expect: { text: '본문' },
    },
    {
      kind: 'exact',
      hand: 'files',
      verb: 'write',
      args: { path: join(root, 'b.md'), text: '비밀 글' },
    },
  ];
  const script: ScriptSpec = {
    goal: '읽고 쓰기',
    scope: { hands: ['files'], folders: [root] },
    steps,
    limits: { seconds: 10, retries: 0, l2_turns: 3 },
  };
  const events: { kind: string; data: Record<string, unknown> }[] = [];
  const run = new ScriptRun('f1', script, false, {
    hands: new Hands([new FilesHand(new FilePaths(base), new FileUndo(join(base, 'undo')))]),
    l2: NO_L2,
    confirm: NO_CONFIRM,
    permits: () => permits,
    emit: (kind, data) => events.push({ kind, data: { ...data } }),
    expectMs: 0,
  });
  assert.equal(await run.run(), 'failed');
  assert.deepEqual(
    events.filter((e) => e.kind === 'step.fail').map((e) => e.data.code),
    ['no_grant'],
  );
  assert.equal(StepLabel.of(steps[1] as StepSpec), "'b.md' 쓰기");
});
