import type { Json } from './json';

/**
 * 로컬(stdio) MCP 커넥터 하나의 실행 (검색 S8 (a), 2026-12-05, docs/검색.md 13h): npm 패키지 하나(정확한 버전)를 npx로 띄운다.
 * 서버가 거른 값이지만 CLI 설정에 그대로 쓰므로 모양을 다시 본다 (서버 LocalMcp와 같은 규칙). 내 컴퓨터 러너에만 온다.
 * 띄우기 직전에 짧은 실행기(node -e)가 npm 레지스트리의 integrity를 처음 확인한 값과 맞춰 보고, 다르면 띄우지 않는다
 * (처음 본 것을 믿는 방식: 같은 버전 번호로 다른 내용이 올라오면 막는다. npx는 받은 파일을 그 integrity와 맞춘다)
 */
export class LocalMcp {
  private static readonly PACKAGE =
    /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*@[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$/;
  private static readonly INTEGRITY = /^sha(256|384|512)-[A-Za-z0-9+/=]{20,200}$/;
  private static readonly ENV_NAME = /^[A-Z][A-Z0-9_]{0,63}$/;
  /** 띄우기 전에 integrity를 맞춰 보는 실행기 (인수: 패키지 · 기대 integrity 또는 - · 패키지의 인수) */
  static readonly LAUNCHER = [
    'const [pkg, want, ...rest] = process.argv.slice(1);',
    "const { execFileSync, spawn } = require('node:child_process');",
    "const win = process.platform === 'win32';",
    "if (want !== '-') {",
    "  let got = '';",
    "  try { got = execFileSync(win ? 'npm.cmd' : 'npm', ['view', pkg, 'dist.integrity'], { encoding: 'utf8', timeout: 60000, shell: win, stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch {}",
    "  if (got !== want) { process.stderr.write('moida: ' + pkg + ' integrity가 처음 확인한 값과 달라요\\n'); process.exit(1); }",
    '}',
    "const child = spawn(win ? 'npx.cmd' : 'npx', ['--yes', pkg, ...rest], { stdio: 'inherit', shell: win });",
    "child.on('exit', (code) => process.exit(code ?? 1));",
    "for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => child.kill(s));",
  ].join('\n');

  private constructor(
    readonly pkg: string,
    readonly args: readonly string[],
    readonly env: Readonly<Record<string, string>>,
    /** 처음 확인한 integrity. 아직이면 null (그때는 맞춰 보지 않는다) */
    readonly integrity: string | null,
  ) {}

  /** next_jobs의 tools[].local. 모양이 틀리면 null (그 커넥터는 붙이지 않는다) */
  static of(raw: Json): LocalMcp | null {
    const pkg = raw.text('package');
    const args = raw.field('args');
    const env = raw.field('env');
    const integrity = raw.text('integrity');
    if (!LocalMcp.PACKAGE.test(pkg) || !Array.isArray(args) || args.length > 20) return null;
    if (!args.every((a) => typeof a === 'string' && a.length <= 200 && !/[\r\n\0]/.test(a)))
      return null;
    if (integrity !== '' && !LocalMcp.INTEGRITY.test(integrity)) return null;
    if (env !== undefined && env !== null && (typeof env !== 'object' || Array.isArray(env)))
      return null;
    const entries = Object.entries((env ?? {}) as Record<string, unknown>);
    const fine = entries.every(
      ([k, v]) => LocalMcp.ENV_NAME.test(k) && typeof v === 'string' && !/[\r\n\0]/.test(v),
    );
    if (!fine || entries.length > 10) return null;
    const values = Object.fromEntries(entries as [string, string][]);
    return new LocalMcp(pkg, args as string[], values, integrity || null);
  }

  /** CLI 설정의 실행 명령 */
  get command(): string {
    return 'node';
  }

  /** CLI 설정의 인수: 실행기 · 패키지 · 기대 integrity · 패키지의 인수 */
  get argv(): string[] {
    return ['-e', LocalMcp.LAUNCHER, this.pkg, this.integrity ?? '-', ...this.args];
  }
}
