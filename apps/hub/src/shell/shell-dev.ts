import type { ShellWords } from './shell-words';

// 묻지 않는 빌드 · 테스트 (docs/허브.md 8f장): 이름으로 아는 도구와, 이름이 빌드 · 테스트인 저장소의 스크립트.
// 저장소의 코드를 돌리는 일이라 그 안에서 무엇을 하는지는 보지 못한다. 배포 · 올리기로 읽히는 말이 하나라도 있으면 묻는다.
// 새 패키지를 더하는 것 · 파일 하나를 그대로 돌리는 것(node x.js · python x.py)은 묻는다

type Rule = (args: readonly string[], words: ShellWords) => boolean;

const set = (words: string) => new Set(words.split(' '));

/** 스크립트 이름의 마디: 하나는 있어야 한다 (test:unit · db:check) */
const WORK = set(
  'test tests spec unit e2e integration coverage build compile bundle lint format fmt prettier check typecheck types tsc dev start serve preview storybook watch codegen typegen generate clean',
);
/** 하나라도 있으면 묻는다 (이름 · 넘기는 인자) */
const OUTWARD =
  /(^|[^a-z])(deploy|publish|release|push|upload|ship|prod|production|reset|drop|delete|remove|destroy|send|migrate|seed)([^a-z]|$)/i;

/** 이름만으로 아는 도구. 값은 첫 말이 될 수 있는 것 (null이면 아무 말이나) */
const TOOLS = new Map<string, Set<string> | null>([
  ...'tsc tsgo vue-tsc svelte-check eslint oxlint stylelint prettier biome vitest jest mocha ava knip madge webpack rollup esbuild pytest ruff mypy black isort flake8 pyright gofmt golangci-lint rustfmt rubocop rspec phpunit ktlint swiftlint clang-format shellcheck hadolint actionlint'
    .split(' ')
    .map((name) => [name, null] as const),
  ['playwright', set('test')],
  ['cypress', set('run')],
  ['next', set('build dev start lint typegen')],
  ['vite', set('build dev preview')],
  ['astro', set('build dev check preview')],
  ['nuxt', set('build dev typecheck preview')],
  ['storybook', set('build dev')],
  ['prisma', set('generate validate format')],
  ['cargo', set('build b test t check c clippy fmt doc tree metadata bench run r nextest')],
  ['go', set('build test vet fmt list doc version run generate')],
  ['dotnet', set('build test restore format run')],
  ['swift', set('build test')],
  ['flutter', set('test analyze build')],
  ['dart', set('test analyze format')],
]);
/** 다른 프로그램을 끼우는 옵션 (go test -exec · cargo --config · eslint의 것은 저장소의 코드와 같다) */
const HOOKING = /^--?(exec|toolexec|vettool|overlay|config-env|rustc-wrapper)(=|$)/;

const INSTALL =
  /^(-s|--(silent|frozen-lockfile|no-frozen-lockfile|immutable|prefer-offline|offline|ignore-scripts|no-audit|no-fund|prod|production|lockfile-only|legacy-peer-deps))$/;
/** 스크립트 앞에 오는 꾸러미 도구의 옵션 */
const PACKAGE_FLAG =
  /^(-[srwq]|--(silent|recursive|workspace-root|quiet|if-present|parallel|stream)|--(filter|workspace)=.+)$/;

const script: Rule = ([name = '', ...rest], words) =>
  /^[\w:.-]+$/.test(name) &&
  !/\.[a-z]+$/i.test(name) &&
  !OUTWARD.test(name) &&
  name.split(/[:._-]/).some((part) => WORK.has(part)) &&
  passed(rest, words);

const passed: Rule = (args, words) =>
  words.args(args) && !args.some((a) => (!/[/.]/.test(a) && OUTWARD.test(a)) || HOOKING.test(a));

const tool: Rule = ([name = '', ...rest], words) => {
  const first = TOOLS.get(name);
  if (first === undefined) return false;
  if (name === 'cargo' && rest.some((a) => a.startsWith('--config'))) return false;
  // go run 주소@버전은 받아서 바로 돌린다
  if (name === 'go' && rest.some((a) => a.includes('@'))) return false;
  return (first === null || first.has(rest[0] ?? '')) && passed(rest, words);
};

/** npx · pnpm exec: 앞의 옵션을 떼고 아는 도구만 */
const launched: Rule = (args, words) => {
  const at = args.findIndex((a) => !/^(-y|--(yes|no|no-install)?)$/.test(a));
  return at >= 0 && tool(args.slice(at), words);
};

/** 다른 저장소 · 설정으로 바꾸는 옵션 */
const ELSEWHERE = /:\/\/|^--(registry|userconfig|globalconfig|config)\b/;

const packages: Rule = (args, words) => {
  if (args.some((a) => ELSEWHERE.test(a) && !/localhost|127\.0\.0\.1/.test(a))) return false;
  let at = 0;
  while (at < args.length) {
    const a = args[at] as string;
    if (PACKAGE_FLAG.test(a)) at += 1;
    else if (/^(--filter|-F|--workspace)$/.test(a)) at += 2;
    else if (/^(-C|--dir|--prefix|--cwd)$/.test(a) && words.near(args[at + 1] ?? '..')) at += 2;
    else break;
  }
  const [sub = '', ...rest] = args.slice(at);
  if (['install', 'i', 'ci'].includes(sub)) return rest.every((a) => INSTALL.test(a));
  if (['list', 'ls', 'why', 'outdated', 'view', 'info', 'root', 'bin', '-v'].includes(sub))
    return true;
  if (sub === 'audit') return !rest.includes('fix') && !rest.includes('--fix');
  if (sub === 'exec') return launched(rest, words);
  if (sub === 'run' || sub === 'run-script') return script(rest, words);
  return script([sub === 't' ? 'test' : sub, ...rest], words) || tool([sub, ...rest], words);
};

const make: Rule = (args) =>
  args.length > 0 &&
  args.every((a) => (a.startsWith('-') ? /^-(j\d*|k|s)$/.test(a) : /^[\w:.-]+$/.test(a))) &&
  args.filter((a) => !a.startsWith('-')).every((a) => WORK.has(a.split(/[:._-]/)[0] ?? '')) &&
  !args.some((a) => OUTWARD.test(a));

const TASK =
  /^(:?[\w-]+:)*(test|check|build|assemble|classes|testClasses|compile\w*|verify|package|clean|lint\w*|tasks|dependencies)$/;
const jvm: Rule = (args) =>
  args.some((a) => TASK.test(a)) &&
  args.every((a, i) =>
    a.startsWith('-')
      ? /^(-[qBoe]|-am|-pl|-DskipTests|--(info|stacktrace|no-daemon|offline|tests|quiet|parallel))$/.test(
          a,
        )
      : TASK.test(a) || /^(-pl|--tests)$/.test(args[i - 1] ?? ''),
  );

const pip: Rule = ([sub = '', ...rest], words) => {
  if (['list', 'show', 'freeze', 'check'].includes(sub)) return true;
  // 저장소에 적힌 것만 깐다
  return (
    sub === 'install' &&
    rest.length === 2 &&
    /^(-r|-e|--requirement|--editable)$/.test(rest[0] as string) &&
    !(rest[1] as string).includes(':') &&
    words.near(rest[1] as string)
  );
};

const python: Rule = (args, words) => {
  const [first, name = '', ...rest] = args;
  if (first === 'manage.py') return ['test', 'check'].includes(name) && passed(rest, words);
  if (first !== '-m') return false;
  if (name === 'pip') return pip(rest, words);
  if (['unittest', 'compileall', 'py_compile', 'json.tool', 'venv'].includes(name))
    return passed(rest, words);
  return tool([name, ...rest], words);
};

/** 테스트 · 문법 검사만. 앞에 끼우는 모듈은 이름이나 폴더 안의 것 */
const node: Rule = (args, words) =>
  args.some((a) => /^--(test|check)$/.test(a)) &&
  args.every((a) =>
    a.startsWith('-')
      ? /^(-r|-c|--(test|check|watch|require|import|test-only|enable-source-maps|experimental-[\w-]+|no-warnings|test-force-exit|test-(name-pattern|reporter|concurrency|timeout)(=.*)?|(import|require|disable-warning)=.*))$/.test(
          a,
        ) && !/^--(import|require)=(data|https?|file):/.test(a)
      : !/^(data|https?|file):/.test(a) && words.near(a),
  );

const NAMES = /^[\w@.][\w@.-]*$/;
const compose: Rule = (args, words) => {
  const rest = [...args];
  while (rest[0] === '-f' && words.near(rest[1] ?? '..')) rest.splice(0, 2);
  const [sub = '', ...more] = rest;
  return (
    ['ps', 'logs', 'up', 'build', 'start', 'stop', 'restart'].includes(sub) &&
    more.every((a) =>
      a.startsWith('-')
        ? /^(-[daf]|--(detach|build|wait|follow|all|no-deps|tail=\d+))$/.test(a)
        : NAMES.test(a),
    )
  );
};
const docker: Rule = ([sub = '', ...rest], words) => {
  if (sub === 'compose') return compose(rest, words);
  return ['ps', 'images', 'version', 'logs'].includes(sub);
};

const behind =
  (first: string, install: readonly string[]): Rule =>
  ([sub = '', ...rest], words) =>
    sub === first ? tool(rest, words) : install.includes(sub) && rest.length === 0;

const PROGRAMS = new Map<string, Rule>([
  ...['npm', 'pnpm', 'bun'].map((name) => [name, packages] as const),
  ['yarn', (args, words) => args.length === 0 || packages(args, words)],
  ...['npx', 'pnpx', 'bunx'].map((name) => [name, launched] as const),
  ...['make', 'just'].map((name) => [name, make] as const),
  ...['gradle', 'gradlew', 'mvn', 'mvnw'].map((name) => [name, jvm] as const),
  ...['python', 'python3', 'py'].map((name) => [name, python] as const),
  ...['pip', 'pip3'].map((name) => [name, pip] as const),
  ['node', node],
  ['docker', docker],
  ['docker-compose', compose],
  ['uv', behind('run', ['sync', 'lock'])],
  ['poetry', behind('run', ['install', 'show'])],
]);

/** 아는 빌드 · 테스트 명령인가 */
export function devCommand(program: string, args: readonly string[], words: ShellWords): boolean {
  if (program === 'go' && args[0] === 'mod')
    return ['tidy', 'download', 'verify', 'graph', 'why'].includes(args[1] ?? '');
  return PROGRAMS.get(program)?.(args, words) ?? tool([program, ...args], words);
}
