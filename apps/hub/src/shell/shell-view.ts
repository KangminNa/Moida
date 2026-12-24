import { homedir } from 'node:os';
import { isAbsolute, join, parse, resolve, sep } from 'node:path';
import { FilePaths } from '../files/file-paths';
import { HandError, type VerbContext } from '../hands';
import { RunnerCli } from '../runner-cli';
import { Git } from '../workspace/git';
import { ShellPolicy } from './shell-policy';

// 셸의 보기 (docs/허브.md 8f장): 읽기 권한으로 되는 명령. 막을 옵션이 아니라 되는 옵션을 적는다 — 적지 않은 옵션이 하나라도
// 있으면 쓰기 권한이 있어야 한다. 다른 프로그램을 부르는 것(git --ext-diff · --textconv, rg --pre · --hostname-bin),
// 파일을 쓰는 것(git --output), 폴더 밖을 읽는 것(git --no-index, rg -f · -L)은 적지 않았다.
// git은 -로 시작하는 인자를 자리와 상관없이 모두 견준다: 앞 옵션이 --를 값으로 삼키면 그 뒤도 옵션이 된다.
// 쓰기 권한이 없으면(safe) 경로가 모두 권한 안인지 보고, 저장소 · 사람의 설정이 다른 프로그램을 부르지 못하게 조여서 돌린다

export interface ViewRun {
  readonly argv: readonly string[];
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
}

interface View {
  /** name: which · where · <프로그램> --version */
  readonly kind: 'git' | 'rg' | 'name';
  readonly args: readonly string[];
  /** 권한 안이어야 하는 인자 (경로일 수 있는 것) */
  readonly paths: readonly string[];
}

const only = (...forms: readonly string[]) => new RegExp(`^(${forms.join('|')})$`, 's');

/** 고친 내용을 보는 옵션 (diff · log · show) */
const PATCH = [
  '-[puszwbaRWD]|-[Ul]\\d+|-[MCB]\\d*%?|-[SG].*',
  '--(patch|no-patch|raw|patch-with-raw|patch-with-stat|numstat|shortstat|summary|compact-summary)',
  '--(name-only|name-status|full-index|binary|check|exit-code|quiet|text|relative|no-prefix)',
  '--(minimal|patience|histogram|no-renames|irreversible-delete|pickaxe-all|pickaxe-regex)',
  '--(function-context|no-color|color-words|no-color-moved|ignore-cr-at-eol|ignore-space-at-eol)',
  '--(ignore-space-change|ignore-all-space|ignore-blank-lines)',
  '--(stat|dirstat|color|color-moved|word-diff|abbrev|find-renames|find-copies|ignore-submodules)(=.*)?',
  '--(unified|inter-hunk-context|diff-filter|diff-algorithm|anchored|word-diff-regex)=.*',
  '--(src-prefix|dst-prefix)=.*',
];
/** %G · signature는 서명을 확인하려고 gpg를 부른다 */
const FORMAT = '--(format|pretty|sort)=(?!.*(%G|signature)).*';
/** 커밋을 고르는 옵션 (log · show) */
const COMMITS = [
  '-\\d+|-n\\d*|-[iEFPcm]|--cc',
  '--(oneline|graph|all|merges|no-merges|first-parent|reverse|follow|full-history|boundary|source)',
  '--(topo-order|date-order|author-date-order|abbrev-commit|no-abbrev-commit|no-decorate|no-notes)',
  '--(all-match|invert-grep|left-right|cherry-pick|cherry-mark|ancestry-path|simplify-by-decoration)',
  '--(decorate|branches|tags|remotes|date|max-count|skip|since|until|after|before)(=.*)?',
  '--(author|committer|grep)(=.*)?|--pretty',
  FORMAT,
];
/** git의 명령마다 되는 옵션. 여기 없는 명령은 읽기로 보지 않는다 */
const GIT = new Map<string, RegExp>([
  [
    'status',
    only(
      '--|-[sbzu]+|-u(no|normal|all)|--(short|branch|show-stash|long|ahead-behind|no-ahead-behind)',
      '--(renames|no-renames|no-column)',
      '--(porcelain|untracked-files|ignored|ignore-submodules|find-renames|column)(=.*)?',
    ),
  ],
  ['diff', only('--|--(cached|staged|merge-base)', ...PATCH)],
  ['log', only('--', ...PATCH, ...COMMITS)],
  ['show', only('--', ...PATCH, ...COMMITS)],
  [
    'branch',
    only(
      '-[arvli]+|--(all|remotes|verbose|list|show-current|ignore-case|omit-empty|no-color|no-abbrev)',
      '--(contains|no-contains|merged|no-merged|points-at|column|color|abbrev)(=.*)?|--no-column',
      FORMAT,
    ),
  ],
  [
    'rev-parse',
    only(
      '--|-q|--(quiet|verify|symbolic|symbolic-full-name|all|branches|tags|remotes)',
      '--(show-toplevel|show-prefix|show-cdup|git-dir|absolute-git-dir|git-common-dir)',
      '--is-(inside-work-tree|inside-git-dir|bare-repository|shallow-repository)',
      '--(short|abbrev-ref)(=.*)?',
    ),
  ],
  [
    'ls-files',
    only(
      '--|-[cdmoisuktvz]+|-x.*|--(cached|deleted|modified|others|ignored|stage|unmerged|killed)',
      '--(directory|no-empty-directory|exclude-standard|full-name|error-unmatch|eol|deduplicate)',
      '--exclude=.*|--abbrev(=.*)?',
    ),
  ],
]);
/** 이 옵션이 있을 때만 git branch의 이름이 찾는 말이다. 없으면 그 이름의 브랜치를 만든다 */
const LISTS = /^(-[arvi]*l[arvli]*|--list|--(no-)?(contains|merged)(=.*)?|--points-at(=.*)?)$/;

/** rg의 값을 받는 짧은 옵션 → 긴 이름 */
const RG_SHORT: Readonly<Record<string, string>> = {
  e: 'regexp',
  A: 'after-context',
  B: 'before-context',
  C: 'context',
  m: 'max-count',
  M: 'max-columns',
  g: 'glob',
  t: 'type',
  T: 'type-not',
  r: 'replace',
  d: 'max-depth',
  j: 'threads',
  E: 'encoding',
};
const RG_VALUES = new Set([
  ...Object.values(RG_SHORT),
  ...['iglob', 'maxdepth', 'max-filesize', 'sort', 'sortr', 'color', 'colors', 'engine'],
  ...['type-add', 'type-clear', 'context-separator', 'path-separator'],
  ...['field-context-separator', 'field-match-separator'],
]);
const RG_FLAGS = only(
  '-[isSvwxclonNHI0pqaFPUbu.]+',
  '--(files|files-with-matches|files-without-match|count|count-matches|include-zero|only-matching)',
  '--(ignore-case|case-sensitive|smart-case|invert-match|word-regexp|line-regexp|fixed-strings)',
  '--(pcre2|auto-hybrid-regex|multiline|multiline-dotall|text|binary|crlf|null|null-data|trim)',
  '--(line-number|no-line-number|column|no-column|byte-offset|heading|no-heading|pretty|vimgrep)',
  '--(with-filename|no-filename|json|stats|passthru|quiet|no-messages|max-columns-preview)',
  '--(unrestricted|hidden|no-hidden|glob-case-insensitive|one-file-system|type-list)',
  '--no-(ignore|ignore-dot|ignore-exclude|ignore-files|ignore-global|ignore-parent|ignore-vcs)',
  '--no-(require-git|unicode|pcre2-unicode|context-separator|ignore-messages)',
);

export class ShellView {
  constructor(private readonly git = new Git(join(homedir(), '.moida'))) {}

  /** 읽기 권한으로 되는 명령이면 그 모양. 아니면 null */
  static of(argv: readonly string[]): View | null {
    const first = argv[0] ?? '';
    if (first.includes('/') || first.includes('\\')) return null; // PATH의 프로그램만
    const args = argv.slice(1);
    if (args.length === 1 && args[0] === '--version') return { kind: 'name', args, paths: [] };
    const program = ShellPolicy.program(argv);
    if (program === 'git') return ShellView.gitView(args);
    if (program === 'rg') return ShellView.rgView(args);
    if (program !== 'which' && program !== 'where') return null;
    // where는 "폴더:이름" · /R로 다른 폴더를 뒤진다. 이름만 받는다
    const names = args.length > 0 && args.every((a) => a === '-a' || /^\w[\w.+-]*$/.test(a));
    return names ? { kind: 'name', args, paths: [] } : null;
  }

  private static gitView(args: readonly string[]): View | null {
    const [sub = '', ...rest] = args;
    const allowed = GIT.get(sub);
    const paths = rest.filter((a) => !a.startsWith('-'));
    if (!allowed || rest.some((a) => a.startsWith('-') && !allowed.test(a))) return null;
    if (sub === 'branch' && paths.length > 0 && !rest.some((a) => LISTS.test(a))) return null;
    return { kind: 'git', args, paths };
  }

  /** 값이 따로 온 옵션은 붙여서 다시 적는다 (-A 3 → --after-context=3): 값으로 본 것을 rg가 경로로 읽을 수 없게 */
  private static rgView(args: readonly string[]): View | null {
    const options: string[] = [];
    const words: string[] = [];
    let given = false; // 찾을 말을 옵션으로 줬다: 나머지는 모두 경로
    for (let i = 0; i < args.length; i++) {
      const arg = args[i] as string;
      if (arg === '--') {
        words.push(...args.slice(i + 1));
        break;
      }
      const long = /^--([a-z-]+)(=.*)?$/s.exec(arg);
      const short = /^-([isSvwxclonNHI0pqaFPUbu.]*)([eABCmMgtTrdjE])(.*)$/s.exec(arg);
      const name = long?.[1] ?? RG_SHORT[short?.[2] ?? ''] ?? '';
      if (arg === '-' || !arg.startsWith('-')) words.push(arg);
      else if (RG_FLAGS.test(arg)) options.push(arg);
      else if (!RG_VALUES.has(name)) return null;
      else if (long?.[2] || short?.[3]) options.push(arg);
      else if (++i === args.length) return null;
      else options.push(...(short?.[1] ? [`-${short[1]}`] : []), `--${name}=${args[i]}`);
      given ||= name === 'regexp' || arg === '--files' || arg === '--type-list';
    }
    return {
      kind: 'rg',
      args: [...options, ...FilePaths.SECRET_GLOBS.map((g) => `--iglob=${g}`), '--', ...words],
      paths: given ? words : words.slice(1),
    };
  }

  /** 쓰기 권한이 없을 때 돌릴 모양. 권한 밖의 경로가 있으면 HandError */
  async safe(argv: readonly string[], view: View, cwd: string, ctx: VerbContext): Promise<ViewRun> {
    // 폴더의 설정(.yarnrc.yml · rust-toolchain.toml)이 다른 프로그램을 고르지 못하게 맨 위 폴더에서
    if (view.kind === 'name') return { argv, cwd: parse(cwd).root, env: process.env };
    // 이름만 주면 Windows는 지금 폴더의 git.exe · rg.exe를 먼저 띄울 수 있다
    const found = RunnerCli.find(view.kind);
    if (!found) throw new HandError('no_hand', `${view.kind} 프로그램이 없어요`);
    const run = (args: readonly string[], env: NodeJS.ProcessEnv) => ({
      argv: [found.bin, ...found.args(args)],
      cwd,
      env,
    });
    for (const path of view.paths) await ShellView.inside(path, cwd, ctx);
    if (view.kind === 'rg') return run(['--no-config', ...view.args], process.env);
    // log · diff는 안쪽 폴더에서도 저장소 전체를 보인다
    const top = await this.git.ask(cwd, ['rev-parse', '--show-toplevel']);
    if (top && !ctx.allows(await FilePaths.real(top), 'read', 'shell'))
      throw new HandError('out_of_scope', `저장소의 맨 위 폴더가 권한 밖이에요: ${top}`);
    const [sub = '', ...rest] = view.args;
    const plain = ['diff', 'log', 'show'].includes(sub)
      ? ['--no-ext-diff', '--no-textconv', '--submodule=short']
      : [];
    return run([...this.git.fixed, sub, ...plain, ...rest], this.git.env);
  }

  /** 경로일 수 있는 인자: 운영체제가 여는 자리도, git처럼 ..을 글자로 푼 자리도 권한 안이고 비밀이 아니다 */
  private static async inside(word: string, cwd: string, ctx: VerbContext): Promise<void> {
    for (const at of [isAbsolute(word) ? word : `${cwd}/${word}`, resolve(cwd, word)]) {
      const real = await FilePaths.real(sep === '/' ? at : at.replace(/\\/g, '/'));
      if (!ctx.allows(real, 'read', 'shell'))
        throw new HandError('out_of_scope', `권한 밖이에요: ${word}`);
      // HEAD:.env처럼 커밋 안의 파일도
      if (FilePaths.secret(real) || FilePaths.secret(word.slice(word.lastIndexOf(':') + 1)))
        throw new HandError('secure', `비밀 파일이라 보지 않아요: ${word}`);
    }
  }
}
