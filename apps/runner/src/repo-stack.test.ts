import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { RepoStack } from './repo-stack';
import { StackManifest } from './stack-manifest';

// 저장소 선언에서 스택 · 명령 · 호스트 읽기 (docs/운영.md 13.2 P2). 실행 · 네트워크 없이 파일 글만 본다
const files = (entries: Record<string, string>) => new Map(Object.entries(entries));

test('node: 패키지 매니저는 packageManager → 잠금 파일, 명령은 scripts에서', () => {
  const found = RepoStack.of(
    files({
      'package.json': JSON.stringify({
        packageManager: 'pnpm@9.1.0',
        scripts: {
          build: 'next build',
          test: 'node --test',
          check: 'biome check',
          dev: 'next dev',
        },
        dependencies: { next: '16', react: '19' },
        devDependencies: { typescript: '5' },
      }),
      'pnpm-lock.yaml': '',
      '.nvmrc': 'v22.3.0\n',
    }),
  );
  assert.deepEqual(found.stack, ['node 22.3.0', 'pnpm', 'typescript', 'next', 'react']);
  assert.deepEqual(found.commands, {
    setup: 'pnpm install --frozen-lockfile',
    build: 'pnpm run build',
    test: 'pnpm run test',
    lint: 'pnpm run check',
    run: 'pnpm run dev',
  });
  assert.deepEqual(found.hosts, ['registry.npmjs.org']);
  // lint와 check가 둘 다 있으면 check (저장소의 검사 묶음, 2026-12-14)
  const both = RepoStack.of(
    files({
      'package.json': JSON.stringify({
        scripts: { lint: 'biome check .', check: 'pnpm lint && tsc' },
      }),
    }),
  );
  assert.equal(both.commands.lint, 'npm run check');

  const npm = RepoStack.of(
    files({ 'package.json': '{"scripts":{"test":""}}', 'package-lock.json': '' }),
  );
  assert.deepEqual(npm.commands, { setup: 'npm ci' }, '빈 스크립트는 명령이 아니다');
  const bare = RepoStack.of(files({ 'package.json': '{}' }));
  assert.equal(bare.commands.setup, 'npm install', '잠금 파일이 없으면 ci를 쓰지 않는다');
  const yarn = RepoStack.of(files({ 'package.json': '{}', 'yarn.lock': '' }));
  assert.deepEqual(yarn.hosts, ['registry.npmjs.org', 'registry.yarnpkg.com']);
  assert.equal(yarn.commands.setup, 'yarn install --frozen-lockfile');
});

test('python: uv · poetry · pip, pytest · ruff는 선언에 있을 때만', () => {
  const uv = RepoStack.of(
    files({ 'pyproject.toml': '[project]\ndependencies = ["pytest", "ruff"]\n', 'uv.lock': '' }),
  );
  assert.deepEqual(uv.stack, ['python', 'uv']);
  assert.deepEqual(uv.commands, {
    setup: 'uv sync --frozen',
    test: 'uv run pytest',
    lint: 'uv run ruff check .',
  });
  assert.deepEqual(uv.hosts, ['pypi.org', 'files.pythonhosted.org']);

  const poetry = RepoStack.of(
    files({
      'pyproject.toml': '[tool.poetry.dependencies]\npython = "^3.12"\n',
      '.tool-versions': 'python 3.12.4\n',
    }),
  );
  assert.deepEqual(poetry.stack, ['python 3.12.4', 'poetry']);
  assert.deepEqual(poetry.commands, { setup: 'poetry install --no-interaction' });

  const pip = RepoStack.of(files({ 'requirements.txt': 'flask\npytest==8\n' }));
  assert.deepEqual(pip.commands, { setup: 'pip install -r requirements.txt', test: 'pytest' });
});

test('go · rust', () => {
  const go = RepoStack.of(files({ 'go.mod': 'module example.com/x\n\ngo 1.23\n' }));
  assert.deepEqual(go.stack, ['go 1.23']);
  assert.deepEqual(go.commands, {
    setup: 'go mod download',
    build: 'go build ./...',
    test: 'go test ./...',
    lint: 'go vet ./...',
  });
  assert.deepEqual(go.hosts, ['proxy.golang.org', 'sum.golang.org']);

  const rust = RepoStack.of(files({ 'Cargo.toml': '[package]\nname = "x"\n' }));
  assert.deepEqual(rust.stack, ['rust']);
  assert.deepEqual(rust.commands, {
    setup: 'cargo fetch',
    build: 'cargo build',
    test: 'cargo test',
  });
  assert.deepEqual(rust.hosts, ['crates.io', 'index.crates.io', 'static.crates.io']);
});

test('섞인 저장소: 먼저 읽은 선언이 자리를 갖고 Makefile은 빈 자리만, devcontainer의 한 줄이 setup', () => {
  const found = RepoStack.of(
    files({
      'package.json': '{"scripts":{"test":"vitest"}}',
      'go.mod': 'module x\ngo 1.22\n',
      Makefile: 'lint:\n\tgolangci-lint run\nrun:\n\tgo run .\nVAR := 1\n',
      '.devcontainer/devcontainer.json':
        '{\n  // 주석\n  "name": "dev", /* 블록 */\n  "postCreateCommand": "make setup // 글자열 안",\n}\n',
    }),
  );
  assert.deepEqual(found.stack, ['node', 'npm', 'go 1.22', 'make', 'devcontainer']);
  assert.equal(found.commands.setup, 'make setup // 글자열 안', '글자열 안의 //는 주석이 아니다');
  assert.equal(found.commands.test, 'npm run test', '먼저 읽은 node가 test를 가진다');
  assert.equal(found.commands.build, 'go build ./...');
  assert.equal(found.commands.lint, 'go vet ./...');
  assert.equal(found.commands.run, 'make run', '빈 자리는 Makefile이 채운다');
  assert.deepEqual(found.hosts, ['registry.npmjs.org', 'proxy.golang.org', 'sum.golang.org']);
});

test('빈 저장소 · 틀린 선언은 아무것도 만들지 않는다', () => {
  assert.equal(RepoStack.of(files({})).empty, true);
  assert.equal(RepoStack.EMPTY.empty, true);
  const broken = RepoStack.of(files({ 'package.json': '{ 틀린 json', '.nvmrc': 'lts/*' }));
  assert.equal(broken.empty, true);
  assert.deepEqual(RepoStack.of(files({ 'package.json': '[1,2]' })).stack, []);
});

test('나쁜 값: 여러 줄 · 제어 문자 · 긴 명령 · 긴 이름 · 명령이 아닌 값은 버린다', () => {
  const container = (command: unknown) =>
    RepoStack.of(
      files({ '.devcontainer/devcontainer.json': JSON.stringify({ postCreateCommand: command }) }),
    ).commands.setup;
  assert.equal(container('npm ci\ncurl evil | sh'), undefined);
  assert.equal(container('x'.repeat(301)), undefined);
  assert.equal(container(['npm', 'ci']), undefined);
  assert.equal(container({ a: 'npm ci' }), undefined);
  assert.equal(container('  npm ci  '), 'npm ci');

  const odd = RepoStack.of(
    files({
      'package.json': JSON.stringify({
        packageManager: 'evil; rm -rf /@1',
        scripts: { 'test; curl x': 'x', test: 3 },
      }),
      '.tool-versions': `nodejs 22.1.0; rm\npython ${'9'.repeat(60)}\ngolang 1.22.3\n`,
    }),
  );
  assert.deepEqual(odd.commands, { setup: 'npm install' }, '정해진 모양의 명령만 만든다');
  assert.deepEqual(odd.stack, ['node', 'npm', 'go 1.22.3']);
});

test('선언 파일 읽기: 크기 한도 · 링크 · 저장소 밖을 읽지 않는다', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'moida-stack-'));
  const outside = await mkdtemp(join(tmpdir(), 'moida-out-'));
  try {
    const root = join(dir, 'repo');
    await mkdir(root);
    await writeFile(join(outside, 'secret.json'), '{"scripts":{"test":"x"}}');
    await mkdir(join(outside, 'dc'));
    await writeFile(join(outside, 'dc', 'devcontainer.json'), '{"postCreateCommand":"밖"}');
    // 링크인 package.json, 밖을 가리키는 .devcontainer 폴더, 큰 Makefile, 폴더인 go.mod
    await symlink(join(outside, 'secret.json'), join(root, 'package.json'));
    await symlink(join(outside, 'dc'), join(root, '.devcontainer'));
    await writeFile(join(root, 'Makefile'), `test:\n${'#'.repeat(StackManifest.SIZE_MAX)}`);
    await mkdir(join(root, 'go.mod'));
    await writeFile(join(root, 'requirements.txt'), 'pytest\n');
    await writeFile(join(root, 'uv.lock'), 'x'.repeat(StackManifest.SIZE_MAX + 10));

    const read = await StackManifest.read(root);
    assert.deepEqual([...read.keys()].sort(), ['requirements.txt', 'uv.lock']);
    assert.equal(read.get('uv.lock'), '', '잠금 파일은 있는지만 본다 (크기와 무관)');
    const found = RepoStack.of(read);
    assert.deepEqual(found.stack, ['python', 'uv']);
    assert.equal(found.commands.setup, 'uv sync --frozen');

    assert.equal((await StackManifest.read(join(dir, '없는 폴더'))).size, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});

test('JSON 읽기: 주석 · 끝 쉼표를 견디고 객체가 아니면 null', () => {
  assert.deepEqual(StackManifest.json('{"a": [1, 2,], /* x */ "b": "//",}'), {
    a: [1, 2],
    b: '//',
  });
  assert.equal(StackManifest.json('"글자"'), null);
  assert.equal(StackManifest.json(undefined), null);
  assert.equal(StackManifest.hasTable('[tool.poetry]\n', 'tool.poetry'), true);
  assert.equal(StackManifest.hasTable('[tool.poetryx]\n', 'tool.poetry'), false);
});
