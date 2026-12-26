// 아는 개발 명령 가운데 격리에 넣지 않는 것 (docs/허브.md 8f-2장).
//   net: 인터넷이 있어야 끝나는 것(패키지 설치 · 이미지 만들기). 설치 스크립트로 남의 코드가 돌 수도 있어 묻는다
//   local: 이미 있는 것을 보여 주기만 하는 도커 명령. 도커의 소켓은 격리 안에 없다
// 나머지는 null: 격리 안에서 돌리고, 받을 것이 있으면 막혔다고 알린다

const PACKAGES = new Set(['npm', 'pnpm', 'yarn', 'bun']);
const PACKAGE_NET = new Set(['install', 'i', 'ci', 'outdated', 'view', 'info', 'audit']);
/** 값을 다음 말로 받는 옵션 */
const VALUED = new Set(['--filter', '-F', '--workspace', '-C', '--dir', '--prefix', '--cwd', '-f']);

/** 옵션을 뺀 첫 말 */
function first(args: readonly string[]): string {
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string;
    if (VALUED.has(a)) i += 1;
    else if (!a.startsWith('-')) return a;
  }
  return '';
}

export function devFetches(program: string, args: readonly string[]): 'net' | 'local' | null {
  if (PACKAGES.has(program)) {
    const sub = first(args);
    return PACKAGE_NET.has(sub) || (program === 'yarn' && sub === '') ? 'net' : null;
  }
  switch (program) {
    case 'pip':
    case 'pip3':
      return args[0] === 'install' ? 'net' : null;
    case 'python':
    case 'python3':
    case 'py':
      return args[1] === 'pip' && args[2] === 'install' ? 'net' : null;
    case 'uv':
      return ['sync', 'lock'].includes(args[0] ?? '') ? 'net' : null;
    case 'poetry':
      return args[0] === 'install' ? 'net' : null;
    case 'go':
      return args[0] === 'mod' && ['tidy', 'download'].includes(args[1] ?? '') ? 'net' : null;
    case 'dotnet':
      return args[0] === 'restore' ? 'net' : null;
    case 'docker':
      return docker(args[0] === 'compose' ? first(args.slice(1)) : '');
    case 'docker-compose':
      return docker(first(args));
    default:
      return null;
  }
}

function docker(sub: string): 'net' | 'local' {
  return ['up', 'build', 'start', 'restart'].includes(sub) ? 'net' : 'local';
}
