import { lstat } from 'node:fs/promises';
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
// 값을 따로 받는 옵션은 붙여서 다시 적는다: 남은 말은 모두 커밋이나 경로다.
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
/** %G(%+G · %-G도) · signature는 서명을 확인하려고 gpg를 부른다 */
const FORMAT = '--(format|pretty|sort)=(?!.*(%[-+ ]?G|signature)).*';
/** 커밋을 고르는 옵션 (log · show). --follow는 pathspec을 하나만 받아 비밀 파일을 뺄 수 없다 */
const COMMITS = [
  '-\\d+|-n\\d*|-[iEFPcm]|--cc',
  '--(oneline|graph|all|merges|no-merges|first-parent|reverse|no-walk|full-history|boundary|source)',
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
/** 값을 다음 말로도 받는 옵션 (-S 글 · --since 날짜 · -x 글롭) */
const VALUED = {
  diff: /^-[SG]$/,
  log: /^(-[SGn]|--(grep|author|committer|since|until|after|before|max-count|skip|date))$/,
  'ls-files': /^-x$/,
} as const;
/** 고친 내용 · 커밋을 보이는 명령: 비밀 파일을 빼고 보인다 */
const SHOWS = ['diff', 'log', 'show'];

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
  constructor(private readonly git = new Git(join(homedir(), '.moida'), true)) {}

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
    const [sub = '', ...given] = args;
    const allowed = GIT.get(sub);
    const valued = VALUED[sub === 'show' ? 'log' : (sub as keyof typeof VALUED)];
    const rest: string[] = [];
    for (let i = 0; i < given.length; i++) {
      const arg = given[i] as string;
      if (arg === '--') {
        rest.push(...given.slice(i));
        break;
      }
      if (!valued?.test(arg)) rest.push(arg);
      else if (!given[++i]) return null;
      else rest.push(`${arg}${arg.startsWith('--') ? '=' : ''}${given[i]}`);
    }
    const paths = rest.filter((a) => !a.startsWith('-'));
    if (!allowed || rest.some((a) => a.startsWith('-') && !allowed.test(a))) return null;
    if (sub === 'branch' && paths.length > 0 && !rest.some((a) => LISTS.test(a))) return null;
    return { kind: 'git', args: [sub, ...rest], paths };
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
    if (view.kind === 'rg') {
      const near = FilePaths.secretsBelow([cwd, ...view.paths].map((p) => resolve(cwd, p)));
      const hide = near.map((name) => `--iglob=!${name}`);
      return run(['--no-config', ...hide, ...view.args], process.env);
    }
    // log · diff는 안쪽 폴더에서도 저장소 전체를 보인다
    const root = await this.git.ask(cwd, ['rev-parse', '--show-toplevel']);
    const top = root ? await FilePaths.real(root) : null;
    if (top && !ctx.allows(top, 'read', 'shell'))
      throw new HandError('out_of_scope', `저장소의 맨 위 폴더가 권한 밖이에요: ${top}`);
    // 하위 저장소 안의 바뀐 파일은 보지 않는다: 그 저장소의 설정이 부르는 프로그램이 돈다 (.gitmodules보다 이긴다)
    const [sub = '', ...given] = view.args;
    const rest = given.filter((a) => !a.startsWith('--ignore-submodules'));
    if (sub === 'status') rest.unshift('--ignore-submodules=dirty');
    if (!SHOWS.includes(sub)) return run([...this.git.fixed, sub, ...rest], this.git.env);
    if (sub === 'diff') await ShellView.assertTracked(view.paths, cwd, top);
    const blob = sub !== 'log' && (await this.namesBlob(view.paths, cwd));
    const hide = sub === 'diff' && blob ? [] : FilePaths.SECRET_PATHSPECS;
    const plain = [
      '--no-ext-diff',
      '--no-textconv',
      '--submodule=short',
      '--ignore-submodules=dirty',
    ];
    // 빼는 pathspec만 있으면 git이 비밀 파일만 고친 커밋 · 합친 커밋을 목록에서 지운다
    if (sub !== 'diff' && !(await this.namesPath(rest, cwd)))
      plain.push('--full-history', '--sparse');
    return run([...this.git.fixed, sub, ...plain, ...rest, ...hide], this.git.env);
  }

  /** git diff는 저장소 밖이거나 밖의 파일이 끼면 --no-index로 바뀌어 아무 파일이나 견준다 */
  private static async assertTracked(
    words: readonly string[],
    cwd: string,
    top: string | null,
  ): Promise<void> {
    if (top === null) throw new HandError('out_of_scope', `git 저장소가 아니에요: ${cwd}`);
    for (const word of words) {
      const at = resolve(cwd, word);
      if (!(await lstat(at).catch(() => null))) continue;
      const real = await FilePaths.real(at.replace(/\\/g, '/'));
      if (!`${real}/`.startsWith(top === '/' ? '/' : `${top}/`))
        throw new HandError('out_of_scope', `저장소 밖이에요: ${word}`);
    }
  }

  /** 커밋:경로로 파일 하나를 가리키는가. 이름 없이 번호로 가리키는 파일 · 폴더는 비밀인지 몰라 보지 않는다 */
  private async namesBlob(words: readonly string[], cwd: string): Promise<boolean> {
    const sides = words
      .flatMap(ShellView.sides)
      .map((side) => side.replace(/^\^/, ''))
      .filter((side) => side !== '');
    if (sides.length === 0) return false;
    if (sides.some((side) => side.includes('\n')))
      throw new HandError('not_found', '커밋이나 경로에 줄바꿈이 있어요');
    const bare = (side: string) => !side.includes(':');
    const asked = sides.map((side) => (bare(side) ? `${side}^{}` : side)).join('\n');
    const said = await this.git.ask(cwd, ['cat-file', '--batch-check=%(objecttype)'], `${asked}\n`);
    const kinds = (said ?? '').split('\n');
    const hidden = sides.find((side, i) => bare(side) && /^(blob|tree)$/.test(kinds[i] ?? ''));
    if (hidden) throw new HandError('secure', `커밋:경로로 적어 주세요: ${hidden}`);
    return kinds.includes('blob');
  }

  /** 커밋 말고 경로도 적었는가 */
  private async namesPath(rest: readonly string[], cwd: string): Promise<boolean> {
    const cut = rest.indexOf('--');
    if (cut >= 0 && cut < rest.length - 1) return true;
    const words = rest.filter((a) => !a.startsWith('-'));
    if (words.length === 0) return false;
    return !!(await this.git.ask(cwd, ['rev-parse', '--no-revs', '--no-flags', ...words]));
  }

  /** a..b · a...b의 두 쪽 */
  private static sides(word: string): string[] {
    return word.split(/\.{2,3}/);
  }

  /** 커밋 안의 경로(HEAD:.env)가 비밀인가. 두 커밋을 이은 말은 두 쪽 모두 */
  private static hidden(word: string): boolean {
    return [word, ...ShellView.sides(word)].some((side) =>
      side.split(':').some((_, i, all) => FilePaths.secret(all.slice(i).join(':'))),
    );
  }

  /** 경로일 수 있는 인자: 운영체제가 여는 자리도, git처럼 ..을 글자로 푼 자리도 권한 안이고 비밀이 아니다 */
  private static async inside(word: string, cwd: string, ctx: VerbContext): Promise<void> {
    for (const at of [isAbsolute(word) ? word : `${cwd}/${word}`, resolve(cwd, word)]) {
      const real = await FilePaths.real(sep === '/' ? at : at.replace(/\\/g, '/'));
      if (!ctx.allows(real, 'read', 'shell'))
        throw new HandError('out_of_scope', `권한 밖이에요: ${word}`);
      if (FilePaths.secret(real) || ShellView.hidden(word))
        throw new HandError('secure', `비밀 파일이라 보지 않아요: ${word}`);
    }
  }
}
