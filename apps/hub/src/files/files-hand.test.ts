import assert from 'node:assert/strict';
import {
  constants,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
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

test('git · AI 도구의 설정에는 어느 동작으로도 쓰지 않는다. 읽기와 다른 파일은 그대로', async () => {
  const { root, call } = setup();
  mkdirSync(join(root, '.git/hooks'), { recursive: true });
  writeFileSync(join(root, '.git/config'), '[core]\n');
  writeFileSync(join(root, 'evil.sh'), 'touch /tmp/x');
  for (const mode of ['create', 'append', 'replace'])
    for (const name of ['.git/config', '.git/hooks/pre-commit', '.claude/settings.json'])
      assert.equal(
        await code(call('write', { path: join(root, name), text: 'x', mode })),
        'secure',
        `${mode} ${name}`,
      );
  assert.equal(await code(call('mkdir', { path: join(root, '.gemini') })), 'secure');
  const from = join(root, 'evil.sh');
  const hook = join(root, '.git/hooks/post-commit');
  assert.equal(await code(call('move', { from, to: hook })), 'secure');
  const away = { from: join(root, '.git/config'), to: join(root, 'config') };
  assert.equal(await code(call('move', away)), 'secure');
  assert.equal(readFileSync(join(root, '.git/config'), 'utf8'), '[core]\n');
  assert.deepEqual(readdirSync(join(root, '.git/hooks')), []);
  assert.equal(await code(call('read', { path: join(root, '.git/config') })), 'ok');
  // 사본 안의 코드와 사람이 변경 탭에서 보는 설정은 쓴다
  for (const name of ['.claude/worktrees/one/src', '.github/workflows'])
    assert.equal(await code(call('mkdir', { path: join(root, name) })), 'ok', name);
  for (const name of ['.claude/worktrees/one/src/a.ts', '.github/workflows/ci.yml', '.gitignore'])
    assert.equal(await code(call('write', { path: join(root, name), text: 'x' })), 'ok', name);
});

test('링크로 돌아가도 막는다: 설정을 가리키는 링크 · 아직 없는 곳을 가리키는 링크 · 설정의 본체', async () => {
  const { root, outside, call } = setup();
  mkdirSync(join(root, '.git/hooks'), { recursive: true });
  const write = (name: string, mode = 'create') =>
    code(call('write', { path: join(root, name), text: 'x', mode }));
  symlinkSync(join(root, '.git'), join(root, 'data'));
  assert.equal(await write('data/config'), 'secure');
  // 가리키는 곳이 아직 없는 링크: 쓰면 거기에 파일이 생긴다
  symlinkSync('.git/hooks/pre-commit', join(root, 'note.md'));
  symlinkSync(join(outside, 'new.txt'), join(root, 'out.md'));
  symlinkSync('../outside/dir/new.txt', join(root, 'up.md'));
  for (const mode of ['append', 'replace']) {
    assert.equal(await write('note.md', mode), 'secure', mode);
    assert.equal(await write('out.md', mode), 'out_of_scope', mode);
    assert.equal(await write('up.md', mode), 'out_of_scope', mode);
  }
  assert.deepEqual([readdirSync(join(root, '.git/hooks')), readdirSync(outside)], [[], []]);
  symlinkSync(join(root, 'b'), join(root, 'a'));
  symlinkSync(join(root, 'a'), join(root, 'b'));
  assert.equal(await write('a', 'append'), 'out_of_scope', '끝없이 도는 링크');
  // 설정이 링크면 그 본체도 설정이다
  mkdirSync(join(root, 'tools/ai'), { recursive: true });
  symlinkSync('tools/ai', join(root, '.claude'));
  assert.equal(await write('tools/ai/settings.json'), 'secure');
  assert.equal(await write('tools/readme.md'), 'ok');
  // 이름이 .git이 아닌 git 폴더 (bare 저장소)
  mkdirSync(join(root, 'store/objects'), { recursive: true });
  mkdirSync(join(root, 'store/refs'));
  assert.equal(await write('store/HEAD'), 'secure', '이제 git 폴더가 된다');
  assert.equal(await write('store/a.txt'), 'ok');
  writeFileSync(join(root, 'store/HEAD'), 'ref: refs/heads/main\n');
  assert.equal(await write('store/config'), 'secure');
});

test('검사한 뒤 파일이나 폴더가 링크로 바뀌면 내용을 쓰지 않는다', async () => {
  const { root, outside } = setup();
  writeFileSync(join(outside, 'a.md'), '그대로');
  symlinkSync(join(outside, 'a.md'), join(root, 'a.md'));
  await assert.rejects(FilePaths.open(join(root, 'a.md'), constants.O_CREAT));
  symlinkSync(outside, join(root, 'dir'));
  assert.equal(await code(FilePaths.open(join(root, 'dir/a.md'), 0)), 'out_of_scope');
  assert.equal(readFileSync(join(outside, 'a.md'), 'utf8'), '그대로');
});

/** 임시 집 폴더 전체에 권한을 준 파일 손 */
function homeSetup() {
  const made = setup();
  const { base, permits, scope } = made;
  const home = { id: '0193e000-0000-7000-8000-0000000000f2', hand: 'files' as const, target: base };
  const all = new Permits(false, [{ ...home, mode: 'write', localOff: false }]);
  permits.deny = (_, hand, target, mode) =>
    all.deny({ ...scope, folders: [base] }, hand, target, mode);
  return made;
}

test('집 폴더에 권한을 줘도 셸 시작 파일에는 쓰지 않는다', async () => {
  const { base, call } = homeSetup();
  writeFileSync(join(base, 'zshrc'), 'export A=1\n');
  symlinkSync('zshrc', join(base, '.zshrc'));
  const write = (name: string) =>
    code(call('write', { path: join(base, name), text: 'x', mode: 'append' }));
  assert.equal(await write('.zshrc'), 'secure', '링크로 모아 둔 것도');
  assert.equal(await write('.bash_profile'), 'secure');
  assert.equal(await write('memo.txt'), 'ok');
  assert.equal(readFileSync(join(base, 'zshrc'), 'utf8'), 'export A=1\n');
});

test('설정을 담는 폴더는 통째로 옮기지 않는다. 그 안의 다른 앱 설정은 그대로 쓴다', async () => {
  const { base, call } = homeSetup();
  const move = (from: string, to: string) =>
    code(call('move', { from: join(base, from), to: join(base, to) }));
  mkdirSync(join(base, 'made/git'), { recursive: true });
  writeFileSync(join(base, 'made/git/config'), '[core]\n');
  assert.equal(await move('made', '.config'), 'secure', '만들어 둔 폴더가 설정이 된다');
  assert.equal(await code(call('mkdir', { path: join(base, '.config/app') })), 'ok');
  const note = { path: join(base, '.config/app/a.json'), text: '{}' };
  assert.equal(await code(call('write', note)), 'ok');
  assert.equal(await move('.config', 'away'), 'secure', '밖에서 고쳐 되돌려 놓을 수 있다');
  mkdirSync(join(base, 'Library'));
  assert.equal(await move('Library', 'lib'), 'secure');
  assert.equal(await move('.config/app', '.config/app2'), 'ok');
  assert.equal(await move('made', 'work/made'), 'ok');
});

test('집 폴더의 설정이 링크면 본체도 막는다. 집 밖의 본체 · 링크인 .config · 스킬 하나의 링크도', async () => {
  const { base, root, call } = homeSetup();
  const write = (name: string) =>
    code(call('write', { path: join(base, name), text: 'x', mode: 'append' }));
  mkdirSync(join(base, 'dot/config/app'), { recursive: true });
  for (const [name, body] of [
    ['.gitconfig', 'dot/gitconfig'],
    ['.zshrc', 'dot/zshrc'],
    ['.config', 'dot/config'],
  ] as const)
    symlinkSync(body, join(base, name));
  for (const name of ['dot/gitconfig', 'dot/zshrc', 'dot/config/fish'])
    assert.equal(await write(name), 'secure', name);
  assert.equal(await code(call('mkdir', { path: join(base, 'dot/config/git') })), 'secure');
  assert.equal(await write('dot/config/app/a.json'), 'ok');
  assert.equal(await write('.config/app/a.json'), 'ok');
  assert.equal(await write('dot/readme.md'), 'ok');
  const away = { from: join(base, 'dot'), to: join(base, 'dot2') };
  assert.equal(await code(call('move', away)), 'secure');
  mkdirSync(join(root, '.agents/skills/one'), { recursive: true });
  mkdirSync(join(root, '.claude/skills'), { recursive: true });
  symlinkSync('../../.agents/skills/one', join(root, '.claude/skills/one'));
  assert.equal(await write('work/.agents/skills/one/SKILL.md'), 'secure');
  assert.equal(await write('work/.agents/readme.md'), 'ok');
  // 본체가 집 밖이어도
  const far = setup();
  const home = join(far.base, 'home');
  mkdirSync(home);
  mkdirSync(join(far.root, 'ai'));
  symlinkSync(join(far.root, 'ai'), join(home, '.claude'));
  const ctx = { allows: () => true, signal: new AbortController().signal } as never;
  const check = new FilePaths(home).check(join(far.root, 'ai/settings.json'), ctx, 'write');
  assert.equal(await code(check), 'secure');
});

test('옮기는 사이 폴더가 링크로 바뀌면 밖의 파일을 덮지 않는다', async () => {
  const { base, root, outside, undoDir, permits, scope } = setup();
  mkdirSync(join(root, 'd'));
  writeFileSync(join(root, 'd/t'), '옛것');
  writeFileSync(join(root, 'n'), '새것');
  writeFileSync(join(outside, 't'), '밖');
  const undo = new FileUndo(undoDir);
  const keep = undo.keep.bind(undo);
  undo.keep = async (path) => {
    const copy = await keep(path);
    renameSync(join(root, 'd'), join(root, 'd0'));
    symlinkSync(outside, join(root, 'd'));
    return copy;
  };
  const hand = new FilesHand(new FilePaths(base), undo);
  const ctx = {
    allows: (t: string, m: Mode = 'read') => permits.deny(scope, 'files', t, m) === null,
  } as never;
  const moved = hand.verbs.move?.run({ from: join(root, 'n'), to: join(root, 'd/t') }, ctx);
  assert.equal(await code(moved as Promise<unknown>), 'out_of_scope');
  assert.equal(readFileSync(join(outside, 't'), 'utf8'), '밖');
});

test('읽은 글의 비밀은 가린다', async () => {
  const { root, call } = setup();
  writeFileSync(
    join(root, 'log.txt'),
    'token=abcdefgh12345678 key=ghp_123456789012345678901234567890AB',
  );
  const read = await call('read', { path: join(root, 'log.txt') });
  assert.match(String(read.text), /^token=\[비밀 \w{4}\] key=\[비밀 \w{4}\]$/);
  // 가려진 글을 그대로 쓰면 원래 비밀값이 지워진다
  const back = call('write', { path: join(root, 'log.txt'), text: read.text, mode: 'replace' });
  assert.equal(await code(back), 'secure');
  assert.match(readFileSync(join(root, 'log.txt'), 'utf8'), /ghp_1234/);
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
