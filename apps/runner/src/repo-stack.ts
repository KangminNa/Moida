import { StackManifest } from './stack-manifest';

/** 명령의 자리 (프로젝트의 commands와 같은 이름) */
export type StackCommand = 'setup' | 'typecheck' | 'build' | 'test' | 'lint' | 'run';
export type StackCommands = Partial<Record<StackCommand, string>>;

// 저장소의 선언 파일에서 읽은 환경 (docs/운영.md 13.2 · D22 · D24, P2): 스택 · 명령 · 필요한 패키지 저장소 호스트.
// 아무것도 실행하지 않고 네트워크도 쓰지 않는다: 받은 파일 글(RepoFiles가 크기 · 링크를 본 것)만 읽는 규칙이다.
// 명령은 선언에서 고른 정해진 모양만 만든다 (pnpm run test 같은). 저장소에 적힌 글을 그대로 명령으로 쓰는 것은
// devcontainer의 postCreateCommand 하나뿐이고, 그것도 한 줄 · 길이 · 제어 문자를 본다.
// 우선순위는 저장소 설정(code-github의 setup · checks) → 프로젝트의 commands → 여기서 읽은 값 (CodeCommands)
export class RepoStack {
  static readonly STACK_MAX = 12;
  static readonly ITEM_MAX = 40;
  static readonly COMMAND_MAX = 300;
  static readonly HOSTS_MAX = 20;
  static readonly EMPTY = new RepoStack([], {}, []);
  private static readonly ORDER: readonly StackCommand[] = [
    'setup',
    'typecheck',
    'build',
    'test',
    'lint',
    'run',
  ];
  private static readonly VERSION = /^v?(\d+(?:\.\d+){0,2})$/;
  private static readonly TOOLS: Readonly<Record<string, string>> = {
    nodejs: 'node',
    node: 'node',
    python: 'python',
    golang: 'go',
    go: 'go',
    rust: 'rust',
    java: 'java',
    ruby: 'ruby',
    pnpm: 'pnpm',
    bun: 'bun',
  };
  private static readonly NPM_HOST = 'registry.npmjs.org';
  private static readonly FRAMEWORKS: readonly (readonly [string, string])[] = [
    ['typescript', 'typescript'],
    ['next', 'next'],
    ['react', 'react'],
    ['vue', 'vue'],
    ['svelte', 'svelte'],
    ['@nestjs/core', 'nestjs'],
    ['express', 'express'],
    ['vite', 'vite'],
  ];

  private constructor(
    readonly stack: readonly string[],
    readonly commands: StackCommands,
    /** 준비 · 빌드가 닿아야 하는 패키지 저장소 호스트 */
    readonly hosts: readonly string[],
  ) {}

  get empty(): boolean {
    return this.stack.length === 0 && Object.keys(this.commands).length === 0;
  }

  /** files: 저장소 맨 위의 선언 파일 (이름 → 글. 잠금 파일은 있는지만 보므로 빈 글) */
  static of(files: ReadonlyMap<string, string>): RepoStack {
    const stack: string[] = [];
    const commands: StackCommands = {};
    const hosts: string[] = [];
    const add = (part: { stack: string[]; commands: StackCommands; hosts: string[] } | null) => {
      if (!part) return;
      stack.push(...part.stack);
      hosts.push(...part.hosts);
      for (const name of RepoStack.ORDER)
        if (commands[name] === undefined && part.commands[name] !== undefined)
          commands[name] = part.commands[name];
    };
    const versions = RepoStack.versions(files);
    add(RepoStack.node(files, versions));
    add(RepoStack.python(files, versions));
    add(RepoStack.go(files));
    add(RepoStack.rust(files));
    add(RepoStack.make(files));
    for (const [tool, version] of versions)
      if (!stack.some((s) => s === tool || s.startsWith(`${tool} `)))
        stack.push(`${tool} ${version}`);
    const container = StackManifest.json(files.get('.devcontainer/devcontainer.json'));
    if (container) {
      stack.push('devcontainer');
      const setup = RepoStack.line(container.postCreateCommand);
      if (setup) commands.setup = setup;
    }
    return new RepoStack(
      [...new Set(stack.filter((s) => s.length <= RepoStack.ITEM_MAX))].slice(
        0,
        RepoStack.STACK_MAX,
      ),
      commands,
      [...new Set(hosts)].slice(0, RepoStack.HOSTS_MAX),
    );
  }

  /** .tool-versions · .nvmrc의 도구 버전 (숫자 버전만) */
  private static versions(files: ReadonlyMap<string, string>): Map<string, string> {
    const found = new Map<string, string>();
    for (const row of (files.get('.tool-versions') ?? '').split('\n').slice(0, 50)) {
      const [name, version] = row.trim().split(/\s+/);
      const tool = RepoStack.TOOLS[name ?? ''];
      const number = RepoStack.VERSION.exec(version ?? '')?.[1];
      if (tool && number && !found.has(tool)) found.set(tool, number);
    }
    const nvm = RepoStack.VERSION.exec((files.get('.nvmrc') ?? '').trim())?.[1];
    if (nvm && !found.has('node')) found.set('node', nvm);
    return found;
  }

  private static node(files: ReadonlyMap<string, string>, versions: Map<string, string>) {
    const pkg = StackManifest.json(files.get('package.json'));
    if (!pkg) return null;
    const declared = /^(pnpm|yarn|npm|bun)@/.exec(String(pkg.packageManager ?? ''))?.[1];
    const lock = files.has('pnpm-lock.yaml')
      ? 'pnpm'
      : files.has('yarn.lock')
        ? 'yarn'
        : files.has('bun.lockb')
          ? 'bun'
          : files.has('package-lock.json')
            ? 'npm'
            : null;
    const pm = declared ?? lock ?? 'npm';
    const locked = lock === pm;
    const setup =
      pm === 'npm'
        ? locked
          ? 'npm ci'
          : 'npm install'
        : `${pm} install${locked ? ' --frozen-lockfile' : ''}`;
    const scripts = StackManifest.record(pkg.scripts);
    const script = (...names: string[]) => {
      const name = names.find((n) => typeof scripts[n] === 'string' && scripts[n] !== '');
      return name ? `${pm} run ${name}` : undefined;
    };
    const deps = {
      ...StackManifest.record(pkg.dependencies),
      ...StackManifest.record(pkg.devDependencies),
    };
    const version = versions.get('node');
    const commands: StackCommands = { setup };
    const found = {
      typecheck: script('typecheck', 'type-check'),
      build: script('build'),
      test: script('test'),
      // check가 있으면 저장소의 검사 묶음으로 보고 먼저 고른다 (2026-12-14: Moida의 lint는 Biome뿐이고 check가 경계 · 구조 검사까지)
      lint: script('check', 'lint'),
      run: script('dev', 'start'),
    };
    for (const [name, line] of Object.entries(found))
      if (line) commands[name as StackCommand] = line;
    return {
      stack: [
        version ? `node ${version}` : 'node',
        pm,
        ...RepoStack.FRAMEWORKS.filter(([dep]) => dep in deps).map(([, name]) => name),
      ],
      commands,
      hosts: pm === 'yarn' ? [RepoStack.NPM_HOST, 'registry.yarnpkg.com'] : [RepoStack.NPM_HOST],
    };
  }

  private static python(files: ReadonlyMap<string, string>, versions: Map<string, string>) {
    const project = files.get('pyproject.toml');
    const requirements = files.get('requirements.txt');
    const uv = files.has('uv.lock');
    if (project === undefined && requirements === undefined && !uv) return null;
    const poetry = !uv && StackManifest.hasTable(project, 'tool.poetry');
    const text = `${project ?? ''}\n${requirements ?? ''}`;
    const via = uv ? 'uv run ' : poetry ? 'poetry run ' : '';
    const commands: StackCommands = {
      setup: uv
        ? 'uv sync --frozen'
        : poetry
          ? 'poetry install --no-interaction'
          : requirements !== undefined
            ? 'pip install -r requirements.txt'
            : 'pip install -e .',
    };
    if (/\bpytest\b/.test(text)) commands.test = `${via}pytest`;
    if (/\bruff\b/.test(text)) commands.lint = `${via}ruff check .`;
    const version = versions.get('python');
    return {
      stack: [
        version ? `python ${version}` : 'python',
        ...(uv ? ['uv'] : poetry ? ['poetry'] : []),
      ],
      commands,
      hosts: ['pypi.org', 'files.pythonhosted.org'],
    };
  }

  private static go(files: ReadonlyMap<string, string>) {
    const mod = files.get('go.mod');
    if (mod === undefined) return null;
    const version = /^go (\d+\.\d+(?:\.\d+)?)\s*$/m.exec(mod)?.[1];
    return {
      stack: [version ? `go ${version}` : 'go'],
      commands: {
        setup: 'go mod download',
        build: 'go build ./...',
        test: 'go test ./...',
        lint: 'go vet ./...',
      },
      hosts: ['proxy.golang.org', 'sum.golang.org'],
    };
  }

  private static rust(files: ReadonlyMap<string, string>) {
    if (!files.has('Cargo.toml')) return null;
    return {
      stack: ['rust'],
      commands: { setup: 'cargo fetch', build: 'cargo build', test: 'cargo test' },
      hosts: ['crates.io', 'index.crates.io', 'static.crates.io'],
    };
  }

  /** Makefile의 흔한 목표 (다른 선언이 정하지 않은 자리만 채운다) */
  private static make(files: ReadonlyMap<string, string>) {
    const text = files.get('Makefile');
    if (text === undefined) return null;
    const targets = new Set(
      [...text.matchAll(/^([A-Za-z][A-Za-z0-9_-]{0,30}):(?!=)/gm)].map((m) => m[1] as string),
    );
    const target = (...names: string[]) => {
      const name = names.find((n) => targets.has(n));
      return name ? `make ${name}` : undefined;
    };
    const commands: StackCommands = {};
    const found = {
      setup: target('setup', 'install'),
      build: target('build'),
      test: target('test'),
      lint: target('lint', 'check'),
      run: target('run', 'dev'),
    };
    for (const [name, line] of Object.entries(found))
      if (line) commands[name as StackCommand] = line;
    return { stack: ['make'], commands, hosts: [] };
  }

  /** 저장소가 적은 명령 한 줄 (postCreateCommand): 글자 한 줄 · 길이 · 제어 문자만 통과 */
  private static line(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    const line = raw.trim();
    // biome-ignore lint/suspicious/noControlCharactersInRegex: 제어 문자를 막는 것이 목적이다
    if (line === '' || line.length > RepoStack.COMMAND_MAX || /[\u0000-\u001f\u007f]/.test(line))
      return null;
    return line;
  }
}
