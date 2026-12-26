import { execFileSync } from 'node:child_process';
import { mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';

// macOS의 격리에서 따로 정하는 것 (docs/허브.md 8f-2장). 사용자마다 하나인 임시 · 캐시 폴더에는 다른 앱의 것도 있어
// 우리 것을 따로 받고(getconf + DIRHELPER_USER_DIR_SUFFIX), 규칙의 끝에 우리 규칙을 덧붙인다 (뒤에 적은 것이 이긴다)

const SUFFIX = 'moda-fence';

export interface MacFolders {
  readonly temp: string;
  readonly cache: string;
  /** 가릴 곳: 모두가 함께 쓰는 임시 · 캐시 폴더 */
  readonly hidden: readonly string[];
  readonly writes: readonly string[];
  readonly env: Readonly<Record<string, string>>;
}

export function macFolders(home: string): MacFolders {
  const at = (name: string, suffix?: string) =>
    realpathSync(
      execFileSync('/usr/bin/getconf', [name], {
        env: { ...process.env, ...(suffix ? { DIRHELPER_USER_DIR_SUFFIX: suffix } : {}) },
        timeout: 5000,
      })
        .toString()
        .trim(),
    );
  const hidden = ['DARWIN_USER_TEMP_DIR', 'DARWIN_USER_CACHE_DIR'].map((n) => at(n));
  const [temp, cache] = [at('DARWIN_USER_TEMP_DIR', SUFFIX), at('DARWIN_USER_CACHE_DIR', SUFFIX)];
  if (hidden.includes(temp) || hidden.includes(cache))
    throw new Error('임시 폴더를 따로 받지 못했어요');
  // Playwright가 브라우저를 띄울 때마다 쓰는 자리
  const marks = join(home, 'Library/Caches/ms-playwright/b');
  mkdirSync(marks, { recursive: true });
  return { temp, cache, hidden, writes: [marks], env: { DIRHELPER_USER_DIR_SUFFIX: SUFFIX } };
}

/** Chromium이 자기 프로세스끼리 쓰는 이름 */
const PORTS =
  '(global-name-prefix "org.chromium.") (global-name-prefix "com.google.chrome.for.testing.")';
const RULES = [
  // 키체인: 비밀번호 · 로그인 토큰
  '(deny mach-lookup (global-name "com.apple.SecurityServer") (global-name "com.apple.securityd.xpc") (global-name "com.apple.securityd"))',
  '(allow sysctl-read (sysctl-name "kern.hv_vmm_present") (sysctl-name "kern.iossupportversion"))',
  `(allow mach-register ${PORTS})`,
  `(allow mach-lookup ${PORTS})`,
  // 다른 프로그램의 환경 변수(토큰)를 읽지 못하게
  '(deny process-info* (target others))',
].join('\n');

/** 규칙은 sandbox-exec -p '…' <bash> -c 의 따옴표 안에 있다. 그 모양이 아니면 던진다: 규칙 없이 돌리지 않는다 */
export function macRules(argv: readonly string[]): readonly string[] {
  const last = argv.at(-1) ?? '';
  const end = /' (\S*\/bash) -c /.exec(last);
  if (!last.includes("sandbox-exec -p '(version 1)") || !end)
    throw new Error('격리 규칙의 모양이 달라 덧붙이지 못했어요');
  return [...argv.slice(0, -1), `${last.slice(0, end.index)}\n${RULES}\n${last.slice(end.index)}`];
}
