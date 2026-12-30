import { devCommand } from './shell-dev';
import { gitCommand } from './shell-git';
import { ShellPolicy } from './shell-policy';
import { ShellView } from './shell-view';
import { ShellWords } from './shell-words';

// 묻지 않고 돌리는 명령 (docs/허브.md 8f장). 위험한 것을 고르지 않고 아는 것을 적는다: 여기 없으면 그 컴퓨터의 사람에게 묻는다.
// 폴더 안을 보는 것 · 저장소 안에서 끝나는 git · 아는 빌드와 테스트. 다른 명령을 부르는 옵션 · 파일을 쓰는 옵션이 끼면 묻는다

/** 어떤 말이 와도 괜찮은 것 (파일을 열지 않는다) */
const PLAIN = new Set(['echo', 'printf', 'true', 'false', 'basename', 'dirname', 'pwd', 'whoami']);
/** 되는 옵션. 나머지 말은 폴더 안의 경로 */
const READS: Readonly<Record<string, RegExp>> = {
  ls: /^(-[A-Za-z1]+|--(all|color(=\w+)?|group-directories-first|human-readable|recursive))$/,
  cat: /^-[nbsAETv]+$/,
  head: /^(-[nc]?[+-]?\d*|-q|--(lines|bytes)=[+-]?\d+)$/,
  tail: /^(-[nc]?[+-]?\d*|-[qfF]+|--(lines|bytes)=[+-]?\d+)$/,
  wc: /^-[lwcmL]+$/,
  stat: /^(-[cfLtx]|--(format|printf)=.*)$/,
  file: /^(-[bihLk]+|--mime(-type)?)$/,
  du: /^(-[shackmd\d]+|--max-depth=\d+)$/,
  df: /^-[hkT]+$/,
  tree: /^-[adfLhspCDI]+$/,
  sort: /^(-[nrufhVbdgM]+|-[kt].*)$/,
  cut: /^(-[dfbcs].*|--(complement|only-delimited))$/,
  tr: /^-[cdsC]+$/,
  // -r은 안의 링크를 따라간다
  diff: /^(-[uNqbBwiy]+|-U\d+|--(brief|unified|side-by-side|color))$/,
  cmp: /^-[bls]+$/,
  realpath: /^$/,
  md5sum: /^-c$/,
  sha256sum: /^-c$/,
  shasum: /^-(a|c)$/,
  mkdir: /^-p$/,
  touch: /^$/,
};
/** 첫 말이 찾을 글인 것 */
const GREP =
  /^(?!-[A-Za-z]*R)(-[A-DF-Zabchilnoqrsvwxyz]*[EFGP]?[A-Za-z]*\d*|--(include|exclude|exclude-dir|color|colour|max-count|context|after-context|before-context)=[^/]*|--(line-number|ignore-case|only-matching|count|recursive|invert-match|word-regexp|files-with-matches|no-filename|color))$/;
const FIND_FLAG = /^(-(print|print0|prune|empty|not|o|or|a|and|false|true|depth)|!|\(|\)|,)$/;
const FIND_VALUE = /^-(name|iname|type|path|ipath|maxdepth|mindepth|size|mtime|mmin|regex|perm)$/;
/** sed -n: 줄 번호 · 무늬로 고른 곳을 보이기만 */
const SED_PRINT = /^(\d+|\$|\/([^/\\\n]|\\.)+\/)(,(\d+|\$|\/([^/\\\n]|\\.)+\/))?p$/;
const LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?([/?].*)?$/;
/** curl이 보일 것: 글과 %{이름}만. @파일은 읽고 %output{파일}은 쓴다 */
const WRITE_OUT = /^(?!@)([^%]|%\{\w+\})*$/;
const REPO_FLAG = /^(-R|--repo)$/;
const GH: Readonly<Record<string, readonly string[]>> = {
  pr: ['view', 'list', 'diff', 'checks', 'status'],
  issue: ['view', 'list', 'status'],
  run: ['view', 'list', 'watch'],
  repo: ['view'],
  release: ['view', 'list'],
};

/** git 뒤의 말에서 어떤 하위 명령에도 붙는 옵션을 뗀다. dir은 -C의 폴더 */
export function gitWords(given: readonly string[]): {
  readonly dir: string | null;
  readonly args: readonly string[];
} {
  let args = given;
  for (;;) {
    if (/^--no-(pager|optional-locks)$/.test(args[0] ?? '')) args = args.slice(1);
    else if (args[0] === '-c' && /^core\.quotepath=(off|false)$/i.test(args[1] ?? ''))
      args = args.slice(2);
    else break;
  }
  return args[0] === '-C' ? { dir: args[1] ?? '..', args: args.slice(2) } : { dir: null, args };
}

// biome-ignore lint/complexity/noStaticOnlyClass: 묻지 않는 명령의 문 하나 (ShellHand)
export class ShellSafe {
  /** 그 컴퓨터의 사람에게 물어야 하는가 */
  static asks(argv: readonly string[], cwd: string): boolean {
    return ShellView.of(argv) === null && !ShellSafe.known(argv, new ShellWords(cwd));
  }

  private static known(argv: readonly string[], words: ShellWords): boolean {
    const first = argv[0] ?? '';
    // PATH의 프로그램과, 저장소의 빌드 도구만
    if (
      /[/\\]/.test(first) &&
      !/^(\.[/\\](gradlew|mvnw)(\.bat|\.cmd)?|(\.\/)?node_modules\/\.bin\/[\w-]+)$/.test(first)
    )
      return false;
    const program = ShellPolicy.program(argv);
    const args = argv.slice(1);
    // 저장소 안의 파일은 이름이 echo여도 echo가 아니다: 격리해서 돌릴 빌드 도구로만 본다
    if (/[/\\]/.test(first)) return devCommand(program, args, words);
    if (PLAIN.has(program)) return true;
    const flags = Object.hasOwn(READS, program) ? READS[program] : undefined;
    if (flags) return words.only(args, flags);
    switch (program) {
      case 'git':
        return ShellSafe.git(args, words);
      case 'grep':
      case 'egrep':
      case 'fgrep':
        return words.only(args, GREP, !args.some((a) => /^-[A-Za-z]*[ef]/.test(a)));
      case 'uniq':
        return args.filter((a) => !a.startsWith('-')).length < 2 && words.only(args, /^-[cdiu]+$/);
      case 'jq':
        return (
          !args.some((a) => /\b(env|import|include|modulemeta)\b/i.test(a)) &&
          words.only(args, /^-[rcnesSaj]+$/, true)
        );
      case 'sed':
        return args[0] === '-n' && SED_PRINT.test(args[1] ?? '') && words.only(args.slice(2), /^$/);
      case 'find':
        return ShellSafe.find(args, words);
      case 'date':
        return args.every((a) => a === '-u' || a.startsWith('+'));
      case 'uname':
        return args.every((a) => /^-[a-z]+$/.test(a));
      case 'sleep':
        return args.every((a) => /^\d+(\.\d+)?$/.test(a));
      case 'ps':
        return args.every((a) => /^(aux|ax|-ef|-e|-A|-f)$/.test(a));
      case 'lsof':
        return (
          args.length > 0 &&
          args.every((a) => /^(-[inPt]+(TCP)?(:\d+)?|:\d+|-sTCP:LISTEN)$/.test(a))
        );
      case 'curl':
        return ShellSafe.curl(args);
      case 'gh':
        return (GH[args[0] ?? ''] ?? []).includes(args[1] ?? '') && ShellSafe.gh(args.slice(2));
      default:
        return devCommand(program, args, words);
    }
  }

  private static git(given: readonly string[], words: ShellWords): boolean {
    const { dir, args } = gitWords(given);
    if (dir !== null && !words.near(dir)) return false;
    // 보기 목록은 폴더 하나만 보는 --follow를 받지 않는다
    const view = args[0] === 'log' ? args.filter((a) => a !== '--follow') : args;
    return ShellView.of(['git', ...view]) !== null || gitCommand(args, words);
  }

  private static find(args: readonly string[], words: ShellWords): boolean {
    for (let i = 0; i < args.length; i++) {
      const a = args[i] as string;
      if (FIND_VALUE.test(a)) i += 1;
      else if (!FIND_FLAG.test(a) && (a.startsWith('-') || !words.near(a))) return false;
    }
    return true;
  }

  /** 다른 서버에는 이 컴퓨터의 토큰이 갈 수 있다. --jq는 환경 변수를 보일 수 있다 */
  private static gh(args: readonly string[]): boolean {
    return args.every((a, i) => {
      const repo =
        /^(?:-R=?|--repo=)(.+)$/s.exec(a)?.[1] ?? (REPO_FLAG.test(args[i - 1] ?? '') && a);
      if (repo && !/^(github\.com\/)?[\w.-]+\/[\w.-]+$/.test(repo)) return false;
      return !/\benv\b|^--hostname/i.test(a) && !/:\/\/(?!github\.com\/)/.test(a);
    });
  }

  /** 이 컴퓨터에 띄운 서버를 보는 것만. 바깥 주소에는 읽은 것을 실어 보낼 수 있다 */
  private static curl(args: readonly string[]): boolean {
    let urls = 0;
    for (let i = 0; i < args.length; i++) {
      const a = args[i] as string;
      if (/^(-m|--max-time)$/.test(a)) i += 1;
      else if (/^(-w|--write-out)$/.test(a) && WRITE_OUT.test(args[i + 1] ?? '@')) i += 1;
      else if (a === '-o' && args[i + 1] === '/dev/null') i += 1;
      else if (/^-[sSfivI]+$/.test(a)) continue;
      else if (LOCAL.test(a)) urls += 1;
      else return false;
    }
    return urls > 0;
  }
}
