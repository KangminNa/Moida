// 셸 손이 명령을 어떻게 다루는가 (H3, docs/허브.md 8f장). 명령은 argv 배열 하나이고 셸이 풀지 않는다.
//   blocked: 비밀번호가 AI를 거치게 되는 것(sudo · su …)은 아예 막는다 (원칙 8)
//   readOnly: 읽기 권한으로 되는 것. git의 읽기 명령 · rg · which/where · <프로그램> --version 하나.
//     읽기라도 다른 명령을 부르게 하는 옵션(git -c · --output · --ext-diff, rg --pre)은 빼서 쓰기로 본다
//   risky: 그 컴퓨터의 사람에게 먼저 묻는 것. 지우기 · 밀어 넣기 · 되돌리기 · 원격 · 프로세스 끄기 · 문자열을 받는 해석기,
//     바깥으로 보내기(sends, H3c: curl -d · wget --post · nc …)
//   blocked에는 원격 스크립트(H3c)도 든다: 해석기 한 줄 안에서 받아(curl · wget · iwr) 바로 돌리는 것(| sh · eval · iex · $()),
//     읽을 수 없는 PowerShell -EncodedCommand. 확인 창도 띄우지 않는다 (Freefall _REMOTE_SCRIPT)
// biome-ignore lint/complexity/noStaticOnlyClass: 명령 규칙 한 곳. ShellHand · StepLabel이 함께 쓴다
export class ShellPolicy {
  private static readonly BLOCKED = new Set(['sudo', 'su', 'doas', 'runas', 'pkexec']);

  private static readonly GIT_READ = new Set([
    'status',
    'log',
    'diff',
    'show',
    'branch',
    'rev-parse',
    'ls-files',
  ]);

  /** 그 자체로 지우거나 밖으로 보내거나 끄는 프로그램 */
  private static readonly RISKY = new Set([
    'rm',
    'rmdir',
    'del',
    'erase',
    'rd',
    'shred',
    'dd',
    'mkfs',
    'format',
    'diskutil',
    'kill',
    'killall',
    'pkill',
    'taskkill',
    'shutdown',
    'reboot',
    'halt',
    'ssh',
    'scp',
    'sftp',
    'rsync',
    'remove-item',
  ]);

  /** 글 한 줄을 코드로 돌리는 해석기 (안을 볼 수 없어 늘 묻는다) */
  private static readonly INTERPRETERS: Readonly<Record<string, readonly string[]>> = {
    sh: ['-c'],
    bash: ['-c'],
    zsh: ['-c'],
    fish: ['-c'],
    dash: ['-c'],
    cmd: ['/c', '/k'],
    powershell: ['-command', '-c', '-encodedcommand'],
    pwsh: ['-command', '-c', '-encodedcommand'],
    node: ['-e', '--eval', '-p', '--print'],
    python: ['-c'],
    python3: ['-c'],
    ruby: ['-e'],
    perl: ['-e'],
    osascript: ['-e'],
  };

  /** argv[0]의 이름: 경로 · 확장자(.exe .cmd .bat)를 떼고 소문자 */
  static program(argv: readonly string[]): string {
    const first = (argv[0] ?? '').replace(/\\/g, '/').split('/').at(-1) ?? '';
    return first.replace(/\.(exe|cmd|bat|com|ps1)$/i, '').toLowerCase();
  }

  /** 돌리지 않는 명령이면 그 까닭 (secure), 아니면 null */
  static blocked(argv: readonly string[]): string | null {
    const program = ShellPolicy.program(argv);
    if (ShellPolicy.BLOCKED.has(program)) return `${program}는 비밀번호가 필요해 돌리지 않아요`;
    const flags = ShellPolicy.INTERPRETERS[program];
    if (!flags) return null;
    const rest = argv.slice(1).map((a) => a.toLowerCase());
    if ((program === 'powershell' || program === 'pwsh') && rest.some(ShellPolicy.encoded))
      return '인코딩한 PowerShell 명령은 읽을 수 없어 돌리지 않아요';
    if (!rest.some((a) => flags.includes(a))) return null;
    const text = rest.join(' ');
    if (ShellPolicy.FETCH.test(text) && ShellPolicy.RUN.test(text))
      return '바깥에서 받은 스크립트를 바로 돌리지 않아요';
    return null;
  }

  /** 받기: 네트워크에서 글을 가져오는 것 */
  private static readonly FETCH =
    /\b(curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod|downloadstring|downloadfile)\b/;
  /** 받은 글을 코드로 돌리는 것: 셸 · 해석기로 넘기기, eval · iex, 명령 치환 */
  private static readonly RUN =
    /\|\s*(sudo\s+)?((ba|z|da|k|fi)?sh|python\d*|node|perl|ruby|iex|invoke-expression)\b|\beval\b|\biex\b|invoke-expression|\$\(|`|<\(/;

  /** PowerShell -EncodedCommand와 그 줄임 (-e · -ec · -en… , / 로도) */
  private static encoded(arg: string): boolean {
    const m = /^[-/]([a-z]+)$/.exec(arg);
    if (!m?.[1]) return false;
    return (
      m[1] === 'e' || m[1] === 'ec' || (m[1].startsWith('en') && 'encodedcommand'.startsWith(m[1]))
    );
  }

  /**
   * 바깥으로 보내는 명령 (H3c): 글 · 파일을 실어 보내거나 GET · HEAD가 아닌 요청.
   * 받기만(curl URL · wget URL)은 묻지 않는다. 연결을 여는 nc · telnet · ftp는 늘
   */
  static sends(argv: readonly string[]): boolean {
    const program = ShellPolicy.program(argv);
    const rest = argv.slice(1);
    if (['nc', 'ncat', 'netcat', 'telnet', 'ftp'].includes(program)) return true;
    if (program === 'curl') {
      if (rest.some((a) => /^(-[dFT]|--data|--form|--upload-file|--json)/.test(a))) return true;
      return ShellPolicy.method(rest, /^-X(.+)$/, ['-X', '--request']);
    }
    if (program === 'wget') return rest.some((a) => /^--(post|method|body)-?/.test(a));
    if (['invoke-webrequest', 'invoke-restmethod', 'iwr', 'irm'].includes(program)) {
      const lower = rest.map((a) => a.toLowerCase());
      if (lower.some((a) => a === '-body' || a === '-infile')) return true;
      return ShellPolicy.method(rest, null, ['-method']);
    }
    return false;
  }

  /** 요청 방법이 GET · HEAD가 아닌가 (-X POST · -XPOST · --request=PUT) */
  private static method(rest: readonly string[], joined: RegExp | null, names: string[]): boolean {
    const odd = (m: string | undefined) => !!m && !['GET', 'HEAD'].includes(m.toUpperCase());
    for (let i = 0; i < rest.length; i++) {
      const a = rest[i] ?? '';
      const eq = a.indexOf('=');
      if (eq > 0 && names.includes(a.slice(0, eq).toLowerCase())) {
        if (odd(a.slice(eq + 1))) return true;
        continue;
      }
      if (names.includes(a.toLowerCase()) && odd(rest[i + 1])) return true;
      const m = joined?.exec(a);
      if (m && odd(m[1])) return true;
    }
    return false;
  }

  static readOnly(argv: readonly string[]): boolean {
    const first = argv[0] ?? '';
    if (first.includes('/') || first.includes('\\')) return false; // PATH의 프로그램만
    const program = ShellPolicy.program(argv);
    const rest = argv.slice(1);
    if (program === 'git')
      return (
        ShellPolicy.GIT_READ.has(rest[0] ?? '') &&
        !rest.some((a) => /^--(output|ext-diff|exec)/.test(a))
      );
    if (program === 'rg') return !rest.some((a) => /^(--pre|-z$|--search-zip)/.test(a));
    if (program === 'which' || program === 'where') return true;
    return rest.length === 1 && rest[0] === '--version';
  }

  static risky(argv: readonly string[]): boolean {
    const program = ShellPolicy.program(argv);
    const rest = argv.slice(1).map((a) => a.toLowerCase());
    if (ShellPolicy.RISKY.has(program) || ShellPolicy.sends(argv)) return true;
    const flags = ShellPolicy.INTERPRETERS[program];
    if (flags && rest.some((a) => flags.includes(a))) return true;
    if (program === 'git') {
      const sub = rest[0] ?? '';
      if (['push', 'clean', 'filter-branch', 'filter-repo'].includes(sub)) return true;
      if (sub === 'reset' && rest.includes('--hard')) return true;
      if (sub === 'branch' && rest.some((a) => a === '-d' || a === '--delete')) return true;
      if (sub === 'checkout' && rest.includes('--')) return true;
    }
    if (['npm', 'pnpm', 'yarn', 'cargo', 'gem', 'twine'].includes(program))
      return rest.includes('publish') || rest.includes('unpublish') || rest.includes('upload');
    if (program === 'docker' || program === 'podman')
      return rest.some((a) => ['rm', 'rmi', 'prune', 'push'].includes(a));
    return false;
  }

  /** 확인 창 · 결과에 보일 한 줄 (빈칸이 있는 인자는 따옴표) */
  static line(argv: readonly string[]): string {
    return argv.map((a) => (/[\s"']/.test(a) || a === '' ? JSON.stringify(a) : a)).join(' ');
  }
}
