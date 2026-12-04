import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { CodeEnv, EgressAllow } from './code-env';
import { CodeSpec } from './code-spec';
import { JobProject } from './job-project';
import { Json } from './json';
import { PromptPack } from './prompt-pack';
import { RepoStack } from './repo-stack';

// 코드 작업의 명령 우선순위와 허용 목록 (docs/운영.md 13.2 P2 · D24)
const PACK = PromptPack.read(resolve(__dirname, '../../../skills'));
const TASK = '0196a000-0000-7000-8000-000000000001';
const NODE = RepoStack.of(
  new Map([
    ['package.json', '{"scripts":{"test":"x","lint":"y"}}'],
    ['package-lock.json', ''],
  ]),
);
const project = (commands: Record<string, string>, stack: string[] = []) =>
  JobProject.from(Json.of({ project: { id: 'p1', name: '쇼핑몰', map: '', stack, commands } }));

test('명령의 우선순위: 저장소 설정 → 프로젝트의 commands → 선언에서 읽은 값', () => {
  const none = { setup: null, checks: [] };
  const detected = CodeEnv.plan(none, null, NODE, null);
  assert.equal(detected.setup, 'npm ci');
  assert.deepEqual(detected.checks, ['npm run lint', 'npm run test']);

  const fromProject = CodeEnv.plan(
    none,
    project({ setup: 'make deps', test: 'make test' }),
    NODE,
    null,
  );
  assert.equal(fromProject.setup, 'make deps');
  assert.deepEqual(
    fromProject.checks,
    ['make test'],
    '프로젝트가 검사를 정했으면 읽은 값을 섞지 않는다',
  );

  const partial = CodeEnv.plan(none, project({ build: 'make', run: 'make run' }), NODE, null);
  assert.equal(partial.setup, 'npm ci', '프로젝트에 없는 자리는 읽은 값');
  assert.deepEqual(partial.checks, ['make'], '검증 묶음(P5): build도 검사, run은 검사가 아니다');

  const bundle = RepoStack.of(
    new Map([['package.json', '{"scripts":{"typecheck":"t","test":"x","lint":"y","build":"b"}}']]),
  );
  assert.deepEqual(
    CodeEnv.plan(none, null, bundle, null).checks,
    ['npm run typecheck', 'npm run lint', 'npm run test', 'npm run build'],
    '스택의 검증 묶음은 typecheck → lint → test → build',
  );

  const own = CodeEnv.plan(
    { setup: 'pnpm i', checks: ['pnpm check'] },
    project({ setup: 'make deps', test: 'make test' }),
    NODE,
    null,
  );
  assert.equal(own.setup, 'pnpm i');
  assert.deepEqual(own.checks, ['pnpm check']);

  const empty = CodeEnv.plan(none, null, RepoStack.EMPTY, null);
  assert.equal(empty.setup, null);
  assert.deepEqual(empty.checks, []);
  assert.deepEqual(empty.lines(), []);
});

test('허용 목록: 한 줄에 호스트 하나, 앞의 점은 하위 도메인, #은 주석', () => {
  const allow = EgressAllow.of(
    '# 주석\nregistry.npmjs.org   # npm\n.githubusercontent.com\n\nPyPI.org\n',
  );
  assert.equal(allow.allows('registry.npmjs.org'), true);
  assert.equal(allow.allows('REGISTRY.npmjs.org'), true);
  assert.equal(allow.allows('evil-registry.npmjs.org'), false);
  assert.equal(allow.allows('raw.githubusercontent.com'), true);
  assert.equal(allow.allows('githubusercontent.com'), false);
  assert.equal(allow.allows('pypi.org'), true);
  assert.equal(allow.allows('crates.io'), false);
});

test('허용 목록에 없는 호스트: 열지 않고 알리며, 읽은 setup은 돌리지 않는다 (손으로 적은 setup은 그대로)', () => {
  const none = { setup: null, checks: [] };
  const blocked = CodeEnv.plan(none, null, NODE, EgressAllow.of('pypi.org\n'));
  assert.deepEqual(blocked.blocked, ['registry.npmjs.org']);
  assert.equal(blocked.setup, null);
  assert.equal(blocked.skipped, 'npm ci');
  assert.deepEqual(
    blocked.checks,
    ['npm run lint', 'npm run test'],
    '검사는 그대로 돌려 결과에 적는다',
  );
  assert.equal(blocked.lines().length, 2);
  assert.match(blocked.lines()[0] ?? '', /허용 목록에 없는 호스트: registry\.npmjs\.org/);

  const open = CodeEnv.plan(none, null, NODE, EgressAllow.of('registry.npmjs.org\n'));
  assert.deepEqual(open.blocked, []);
  assert.equal(open.setup, 'npm ci');
  assert.deepEqual(open.lines(), []);

  const unknown = CodeEnv.plan(none, null, NODE, null);
  assert.equal(unknown.blocked, null, '허용 목록을 모르면 막혔다고 하지 않는다');
  assert.equal(unknown.setup, 'npm ci');

  const hand = CodeEnv.plan({ setup: 'npm ci', checks: [] }, null, NODE, EgressAllow.of(''));
  assert.equal(hand.setup, 'npm ci');
  assert.equal(hand.skipped, null);
  assert.equal(hand.lines().length, 1);
});

test('저장소 폴더에서 읽어 CodeSpec의 명령을 정한다', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'moida-env-'));
  try {
    await writeFile(join(dir, 'go.mod'), 'module x\ngo 1.23\n');
    await writeFile(join(dir, 'allow.txt'), 'proxy.golang.org\n');
    const spec = CodeSpec.from(TASK, {
      repo: { url: 'https://git.example.com/a/b.git', base: 'main' },
      paths: ['.'],
      setup: null,
      checks: [],
    });
    const env = await CodeEnv.read(dir, spec, null, join(dir, 'allow.txt'));
    assert.deepEqual(env.blocked, ['sum.golang.org']);
    const planned = spec.withCommands(env.setup, env.checks);
    assert.equal(planned.setup, null);
    assert.deepEqual(planned.checks, ['go vet ./...', 'go test ./...', 'go build ./...']);
    assert.equal(planned.mapsProject, false);

    const missing = await CodeEnv.read(dir, spec, null, join(dir, '없는 파일'));
    assert.equal(missing.blocked, null);
    assert.equal(missing.setup, 'go mod download');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('지도 만들기 일: payload.code.map과 틀 project-map', () => {
  const spec = CodeSpec.from(TASK, {
    repo: { url: 'https://git.example.com/a/b.git', base: 'main' },
    paths: ['AGENTS.md'],
    setup: null,
    checks: [],
    map: true,
  });
  assert.equal(spec.mapsProject, true);
  assert.equal(spec.withCommands('npm ci', []).mapsProject, true);

  const env = CodeEnv.plan(spec, null, NODE, null);
  const brief = env.mapBrief(PACK, project({}));
  assert.match(brief, /# 프로젝트 지도 만들기: 쇼핑몰/);
  assert.match(brief, /읽은 스택: node · npm/);
  assert.match(brief, /- setup: `npm ci`/);
  assert.match(brief, /`project_id` `p1`/);
  const bare = CodeEnv.plan(spec, null, RepoStack.EMPTY, null).mapBrief(PACK, null);
  assert.match(bare, /# 프로젝트 지도 만들기\n/);
  assert.equal(bare.includes('project_map_save'), false, '프로젝트를 모르면 저장을 시키지 않는다');
});
