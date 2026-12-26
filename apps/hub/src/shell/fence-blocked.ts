// 격리가 막은 것을 명령의 출력에서 찾는다 (docs/허브.md 8f-2장). 운영체제는 막았다고 따로 알려 주지 않는다.
// 사람의 허락을 받아 밖에서 다시 돌릴지 Moda가 정하는 데 쓴다. 막은 것이 아닌 실패(테스트 실패)에는 붙이지 않는다

export interface Blocked {
  readonly kind: 'host' | 'path';
  readonly what: string;
}

const MAX = 5;
const HOSTS = [
  /(?:ENOTFOUND|EAI_AGAIN)\s+([\w.-]+)/g,
  /[Cc]ould not resolve host(?:name)?:?\s+["']?([\w.-]+)/g,
  /(?:Failed to resolve|NameResolutionError.*?host=)\s*'?([\w.-]+)/g,
  /lookup ([\w.-]+)(?: on \S+)?: (?:no such host|Temporary failure|dial)/g,
  /(?:ECONNREFUSED|ENETUNREACH)\s+([\w.:[\]-]+)/g,
];
const DENIED =
  '(?:EPERM|EACCES|EROFS|[Oo]peration not permitted|[Pp]ermission denied|[Rr]ead-only file system)';
const PATHS = [
  new RegExp(`${DENIED}[^\\n'"]{0,60}['"]((?:/|~/)[^'"\\n]+)['"]`, 'g'),
  new RegExp(`['"]((?:/|~/)[^'"\\n]+)['"][^\\n]{0,20}${DENIED}`, 'g'),
  new RegExp(`(?:^|[\\s:])((?:/|~/)[^\\s:'"]+):\\s*${DENIED}`, 'gm'),
];
/** 이름은 없지만 격리 안에서만 나는 것: 가짜 터미널을 열지 못함 */
const TERMINAL = /openpty|posix_openpt|forkpty|out of pty devices/i;

export function fenceBlocked(text: string): Blocked[] {
  const found = new Map<string, Blocked>();
  const take = (kind: Blocked['kind'], patterns: readonly RegExp[]) => {
    for (const pattern of patterns)
      for (const [, what] of text.matchAll(pattern))
        if (what) found.set(`${kind} ${what}`, { kind, what: what.slice(0, 200) });
  };
  take('host', HOSTS);
  take('path', PATHS);
  if (TERMINAL.test(text)) found.set('pty', { kind: 'path', what: '터미널 (pty)' });
  return [...found.values()].slice(0, MAX);
}
