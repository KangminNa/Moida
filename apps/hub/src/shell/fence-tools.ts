import { existsSync, realpathSync } from 'node:fs';
import { basename, delimiter, dirname, join } from 'node:path';
import { within } from './fence-place';

// 격리 안에서 읽기만 하는 도구 (docs/허브.md 8f-2장): 집 폴더는 통째로 가리므로 컴파일러 · 패키지 캐시를 따로 연다.
// 로그인이 적히는 파일(.npmrc · .cargo/credentials.toml · .m2/settings.xml …)이 든 폴더는 열지 않고 그 안에서 고른다

const HOME_TOOLS: readonly string[] = [
  '.gitconfig',
  '.config/git/config',
  '.config/git/ignore',
  '.config/git/attributes',
  '.rustup',
  ...['bin', 'registry', 'git', 'env', 'config', 'config.toml', '.package-cache'].map(
    (name) => `.cargo/${name}`,
  ),
  'go/pkg',
  '.nvm',
  '.fnm',
  '.volta',
  '.asdf',
  '.pyenv',
  '.rbenv',
  '.rvm',
  '.sdkman',
  '.bun',
  '.deno',
  '.npm',
  '.pub-cache',
  '.nuget/packages',
  '.m2/repository',
  '.m2/wrapper',
  '.gradle/caches',
  '.gradle/wrapper',
  ...['pnpm', 'mise', 'uv', 'fnm', 'nvm', 'pipx', 'virtualenv'].map((n) => `.local/share/${n}`),
  '.local/lib',
  '.cache/ms-playwright',
  '.cache/uv',
  '.cache/pip',
  '.cache/node',
  'Library/pnpm',
  'Library/Caches/ms-playwright',
  'Library/Python',
];
/** 위 폴더를 열지 않는 자리: 도구 말고 다른 것도 있다 */
const SHARED = ['', '.local', '.cargo', '.config', '.docker', 'Library'];
/** 공개 인증서 파일을 가리키는 것 */
const CERTS = ['NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'REQUESTS_CA_BUNDLE', 'CURL_CA_BUNDLE'];

/** 있는 것만, 링크를 푼 경로로. hidden은 통째로 가리는 폴더 */
export function fenceTools(
  env: NodeJS.ProcessEnv,
  home: string,
  hidden: readonly string[],
): string[] {
  const name = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
  const shared = SHARED.map((d) => join(home, d));
  const out = new Set<string>();
  const add = (path: string) => {
    try {
      const real = realpathSync(path);
      if (!within(home, real)) for (const p of [path, real]) out.add(p);
    } catch {
      // 없는 것
    }
  };
  const covered = (path: string) => hidden.some((h) => within(path, h));
  for (const dir of (env[name] ?? '').split(delimiter)) {
    if (!dir.startsWith('/') || !existsSync(dir)) continue;
    for (const at of new Set([dir, realpathSync(dir)])) {
      if (!covered(at)) continue;
      const up = dirname(at);
      add(basename(at) === 'bin' && !shared.includes(up) && !hidden.includes(up) ? up : at);
    }
  }
  for (const tool of HOME_TOOLS) add(join(home, tool));
  for (const cert of CERTS) if (env[cert] && covered(env[cert])) add(env[cert]);
  return [...out];
}
