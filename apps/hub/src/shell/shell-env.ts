import { SecretScrubber } from '@moida/secrets';
import { ShellPolicy } from './shell-policy';

// 묻지 않고 돌리는 명령에 넘기는 환경 변수 (docs/허브.md 8f장): 토큰 · 키는 뺀다. 저장소의 코드가 함께 돌 수 있어서다.
// 자기 일에 로그인이 드는 도구(gh · 받아 오기만 하는 git)에는 그 도구의 것만 남긴다.
// 사람이 확인 창에서 허락한 명령은 이 길을 거치지 않고 사람의 환경 그대로 돈다

const SECRET_NAME =
  /TOKEN(?!IZ)|SECRET|PASSW|PASSPHRASE|PASSCODE|CREDENTIAL|AUTH(?!OR(?!I[ZS]))|COOKIE|PRIVATE|API_?KEY|ACCESS_?KEY|(^|_)(PAT|PWD|KEYS?)(_|\d|$)/i;
/** 이름이나 값이 걸려도 비밀값이 아닌 것: 폴더 · 프로그램 길 · 화면 연결 */
const PLAIN_NAME = /^(PWD|OLDPWD|PATH|HOME|XAUTHORITY)$/i;
const PROXY_NAME = /_PROXY$/i;
const LOGIN_URL = /^[a-z][\w+.-]*:\/\/[^/\s@]*:[^/\s@]+@/i;
const LOCAL_URL =
  /^[a-z][\w+.-]*:\/\/([^/\s@]*@)?(localhost|127\.0\.0\.1|\[::1\])(:\d+)?([/?#]|$)/i;

const GH_NAME = /^(GH|GITHUB)_(ENTERPRISE_)?TOKEN$/;
const GIT_NAME = /^(SSH_AUTH_SOCK|SSH_AGENT_PID|(GIT|SSH)_ASKPASS|(GH|GITHUB)_TOKEN)$/;
/** 받아 오기만 하는 것. pull은 합치면서 저장소의 훅을 돌려 뺐다 */
const GIT_READS = new Set(['fetch', 'ls-remote', 'clone']);
/** 받아 올 때도 도는 훅(reference-transaction · post-checkout)에 로그인이 넘어가지 않게 */
const NO_HOOKS: GitPair = ['core.hooksPath', process.platform === 'win32' ? 'NUL' : '/dev/null'];

/** 환경 변수로 준 git 설정 하나 (GIT_CONFIG_KEY_n · VALUE_n) */
type GitPair = readonly [key: string, value: string];
/** 안에 든 저장소까지 받지 않는다: 그 저장소의 설정이 부르는 프로그램이 돈다 */
const NO_INNER: GitPair = ['fetch.recurseSubmodules', 'false'];
const GIT_PAIR = /^GIT_CONFIG_(COUNT|(KEY|VALUE)_\d+)$/;

const scrubber = new SecretScrubber();

export interface QuietEnv {
  readonly env: NodeJS.ProcessEnv;
  /** 뺀 것의 이름만 (값은 어디에도 싣지 않는다) */
  readonly withheld: readonly string[];
}

/** 이름이나 값이 비밀값인가. 이 컴퓨터의 DB 주소처럼 바깥에서 쓸 수 없는 것은 남긴다 */
function secret(name: string, value: string): boolean {
  if (PLAIN_NAME.test(name) || PROXY_NAME.test(name)) return false;
  if (SECRET_NAME.test(name)) return true;
  if (LOCAL_URL.test(value)) return false;
  return LOGIN_URL.test(value) || scrubber.scrub(value) !== value;
}

/** 토큰 · 키를 뺀 환경 */
export function quietEnv(argv: readonly string[], source: NodeJS.ProcessEnv): QuietEnv {
  const [program, own] = [ShellPolicy.program(argv), login(argv)];
  const withheld: string[] = [];
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(source)) {
    if (value === undefined || GIT_PAIR.test(name)) continue;
    if (own?.test(name) || !secret(name, value)) env[name] = value;
    else withheld.push(name);
  }
  const pairs = gitPairs(source);
  const kept = pairs.filter(
    ([key, value]) => !/extraheader|:[^/@]+@/i.test(key) && !secret(key, value),
  );
  if (kept.length < pairs.length) withheld.push('GIT_CONFIG_VALUE');
  if (program === 'git' && own) kept.push(NO_HOOKS, NO_INNER);
  // 하나라도 비면 git이 멈춘다: 남긴 것끼리 번호를 다시 붙인다
  if (kept.length > 0) env.GIT_CONFIG_COUNT = String(kept.length);
  for (const [i, [key, value]] of kept.entries()) {
    env[`GIT_CONFIG_KEY_${i}`] = key;
    env[`GIT_CONFIG_VALUE_${i}`] = value;
  }
  return { env, withheld: withheld.sort() };
}

function gitPairs(source: NodeJS.ProcessEnv): GitPair[] {
  const pairs: GitPair[] = [];
  for (let i = 0; i < Number(source.GIT_CONFIG_COUNT ?? 0); i++) {
    const [key, value] = [source[`GIT_CONFIG_KEY_${i}`], source[`GIT_CONFIG_VALUE_${i}`]];
    if (key === undefined || value === undefined) break;
    pairs.push([key, value]);
  }
  return pairs;
}

/** 이 도구에 남길 로그인. 폴더 안의 같은 이름 프로그램(./gh)에는 주지 않는다 */
function login(argv: readonly string[]): RegExp | null {
  if (argv[0] === 'gh') return GH_NAME;
  // -C · -c가 앞에 오면 주지 않는다: 하위 명령이 맨 앞인 모양만
  if (argv[0] === 'git' && GIT_READS.has(argv[1] ?? '')) return GIT_NAME;
  return null;
}
