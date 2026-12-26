import { accessSync, constants, readFileSync, statSync } from 'node:fs';
import { posix, win32 } from 'node:path';

type Env = Readonly<Record<string, string | undefined>>;

/** 파일을 보는 길 (시험은 Windows 경로를 가짜 파일 목록으로) */
export class CliFiles {
  /** 있는 파일이고 (Windows가 아니면) 실행할 수 있다 */
  runnable(file: string, platform: NodeJS.Platform): boolean {
    try {
      if (!statSync(file).isFile()) return false;
      if (platform !== 'win32') accessSync(file, constants.X_OK);
      return true;
    } catch {
      return false;
    }
  }

  read(file: string): string | null {
    try {
      return readFileSync(file, 'utf8');
    } catch {
      return null;
    }
  }
}

// AI CLI를 띄울 실제 명령. 이름(claude · codex · gemini)을 실행 파일과 앞에 붙일 인자로 바꾼다.
//   Windows  npm이 까는 것은 claude.cmd(+ 확장자 없는 sh 파일)라 spawn('claude')는 ENOENT,
//            .cmd를 셸 없이 띄우면 EINVAL이다. .cmd가 부르는 JS 파일을 찾아 node로 바로 띄운다 (cmd.exe의 따옴표 문제도 없다).
//            .exe(공식 설치본 ~/.local/bin/claude.exe)는 그대로 띄운다
//   macOS    Finder · 로그인 항목으로 뜬 앱은 PATH가 짧아 Homebrew · ~/.local/bin을 못 본다. 흔한 설치 폴더를 PATH 뒤에 더 본다
// 찾은 폴더와 이 러너의 node는 자식의 PATH 앞에 둔다 (#!/usr/bin/env node인 CLI가 node를 찾게).
export class CliCommand {
  /** Windows에서 실행 파일로 보는 확장자 (찾는 차례) */
  private static readonly WIN_EXTS = ['.exe', '.cmd', '.bat', '.com'];
  /** npm .cmd 심의 JS 파일: "%dp0%\node_modules\...\cli.js" (옛 npm은 %~dp0) */
  private static readonly SHIM_ENTRY = /"%~?dp0%?\\([^"*?<>|]+?\.[cm]?js)"/i;
  /** Windows에서 자식이 제대로 돌려면 있어야 하는 환경 변수 (없으면 DNS · 임시 폴더 · git bash를 못 찾는다) */
  private static readonly WIN_ENV = [
    'SYSTEMROOT',
    'WINDIR',
    'COMSPEC',
    'PATHEXT',
    'TEMP',
    'TMP',
    'USERPROFILE',
    'APPDATA',
    'LOCALAPPDATA',
    'PROGRAMFILES',
    'PROGRAMDATA',
    'CLAUDE_CODE_GIT_BASH_PATH',
  ];

  constructor(
    /** 찾은 파일 */
    readonly file: string,
    /** spawn에 줄 실행 파일 */
    readonly bin: string,
    /** 인자 앞에 붙일 것 (node로 띄우면 JS 파일) */
    readonly prefix: readonly string[],
    private readonly platform: NodeJS.Platform,
  ) {}

  args(args: readonly string[]): string[] {
    return [...this.prefix, ...args];
  }

  /** 자식의 PATH: CLI가 있는 폴더와 이 러너의 node를 앞에 */
  pathFor(path: string | undefined, node = process.execPath): string {
    const p = CliCommand.pathOf(this.platform);
    const dirs = [p.dirname(this.file), p.dirname(node), ...(path ?? '').split(p.delimiter)];
    return [...new Set(dirs.filter(Boolean))].join(p.delimiter);
  }

  /** 이름이나 경로의 CLI를 찾는다. 없으면 null */
  static find(
    name: string,
    env: Env = process.env,
    platform: NodeJS.Platform = process.platform,
    node = process.execPath,
    files = new CliFiles(),
  ): CliCommand | null {
    const p = CliCommand.pathOf(platform);
    const windows = platform === 'win32';
    const pathLike = name.includes('/') || (windows && name.includes('\\'));
    const dirs = pathLike
      ? ['']
      : [
          ...(CliCommand.envOf(env, 'PATH', platform) ?? '').split(p.delimiter),
          ...CliCommand.usualDirs(env, platform),
        ].filter(Boolean);
    const names =
      windows && p.extname(name) === '' ? CliCommand.WIN_EXTS.map((e) => name + e) : [name];
    for (const dir of dirs) {
      for (const file of names.map((n) => (dir === '' ? n : p.join(dir, n)))) {
        const found = CliCommand.commandOf(file, platform, node, files);
        if (found !== null) return found;
      }
    }
    return null;
  }

  /** Windows에서 자식에게 넘길 시스템 환경 변수. 다른 OS는 빈 값 */
  static systemEnv(
    parent: Env,
    platform: NodeJS.Platform = process.platform,
  ): Record<string, string> {
    if (platform !== 'win32') return {};
    return Object.fromEntries(
      CliCommand.WIN_ENV.flatMap((name) => {
        const value = CliCommand.envOf(parent, name, platform);
        return value === undefined ? [] : [[name, value] as const];
      }),
    );
  }

  private static commandOf(
    file: string,
    platform: NodeJS.Platform,
    node: string,
    files: CliFiles,
  ): CliCommand | null {
    if (!files.runnable(file, platform)) return null;
    if (platform !== 'win32') return new CliCommand(file, file, [], platform);
    const ext = win32.extname(file).toLowerCase();
    if (ext === '.exe' || ext === '.com') return new CliCommand(file, file, [], platform);
    if (ext !== '.cmd' && ext !== '.bat') return null;
    // 셸 없이 띄울 수 없는 배치 파일: npm 심이면 그 JS를 node로. 아니면 쓰지 않는다
    const text = files.read(file);
    const entry = text === null ? undefined : CliCommand.SHIM_ENTRY.exec(text)?.[1];
    if (entry === undefined) return null;
    const script = win32.join(win32.dirname(file), entry);
    if (!files.runnable(script, platform)) return null;
    const local = win32.join(win32.dirname(file), 'node.exe');
    return new CliCommand(file, files.runnable(local, platform) ? local : node, [script], platform);
  }

  /** PATH 밖에서 흔히 까는 곳 (GUI로 뜬 앱의 짧은 PATH를 메운다) */
  private static usualDirs(env: Env, platform: NodeJS.Platform): string[] {
    const p = CliCommand.pathOf(platform);
    if (platform === 'win32') {
      const home = CliCommand.envOf(env, 'USERPROFILE', platform);
      const appData = CliCommand.envOf(env, 'APPDATA', platform);
      const local = CliCommand.envOf(env, 'LOCALAPPDATA', platform);
      return [
        ...(home ? [p.join(home, '.local', 'bin'), p.join(home, '.bun', 'bin')] : []),
        ...(appData ? [p.join(appData, 'npm')] : []),
        // Codex 공식 설치 프로그램의 자리 (2026-12-26)
        ...(local
          ? [p.join(local, 'pnpm'), p.join(local, 'Programs', 'OpenAI', 'Codex', 'bin')]
          : []),
      ];
    }
    const home = env.HOME;
    return [
      ...(home
        ? ['.local/bin', '.claude/local', '.npm-global/bin', '.bun/bin', '.volta/bin'].map((d) =>
            p.join(home, d),
          )
        : []),
      ...(platform === 'darwin' ? ['/opt/homebrew/bin', '/usr/local/bin'] : []),
    ];
  }

  /** 환경 변수 하나. Windows는 이름의 대소문자를 가리지 않는다 (Path) */
  private static envOf(env: Env, name: string, platform: NodeJS.Platform): string | undefined {
    if (env[name] !== undefined || platform !== 'win32') return env[name];
    const key = Object.keys(env).find((k) => k.toUpperCase() === name);
    return key === undefined ? undefined : env[key];
  }

  private static pathOf(platform: NodeJS.Platform): typeof posix {
    return platform === 'win32' ? win32 : posix;
  }
}
