import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, copyFile, mkdir, mkdtemp, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** 앱이 받는 GitHub 공식 CLI (MIT). 올릴 때는 버전과 아래 값을 릴리스의 checksums.txt에서 함께 바꾼다 */
const VERSION = '2.108.0';
const FROM = `https://github.com/cli/cli/releases/download/v${VERSION}`;
const SUMS: Readonly<Record<string, string>> = {
  'macOS_arm64.zip': '1d64e18a3b08c9c22109179b4c7e71efee59851afdcf36a67f0dbedbb77dc509',
  'macOS_amd64.zip': '6cbee34b495083414c5d24539741b1cd0628ac96f8ee1007ca205f1a4a3f50c4',
  'windows_amd64.zip': 'fbf16c540c4c167fd0b55da15e52cd62ee47a36bdb54e3092583699eff301ef7',
  'windows_arm64.zip': 'b5c83ab9c836e89ebbe779902495565903b9eddf98688c7bf4af8898693c087e',
  'linux_amd64.tar.gz': '09e70fd99387e52be0194131aafbac111d3404970ccc0a936f77654bba5f691e',
  'linux_arm64.tar.gz': '46bb1b078dc84ce817b6a14dc1eeb3e1d7c7e6c16f61a84b73ed8a2f4466df02',
};
const LIMIT_MS = 5 * 60_000;

/** 이 컴퓨터에 맞는 파일의 끝 이름. 없는 조합이면 null */
export function ghAsset(platform: NodeJS.Platform, arch: string): string | null {
  const cpu = arch === 'x64' ? 'amd64' : arch;
  const name =
    platform === 'darwin'
      ? `macOS_${cpu}.zip`
      : platform === 'win32'
        ? `windows_${cpu}.zip`
        : `linux_${cpu}.tar.gz`;
  return name in SUMS ? name : null;
}

/** 푸는 명령: 그 운영체제에 늘 있는 것만 쓴다 */
function unpack(file: string, to: string): readonly [string, readonly string[]] {
  if (process.platform === 'darwin') return ['/usr/bin/ditto', ['-x', '-k', file, to]];
  if (process.platform === 'win32')
    return [
      join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'),
      ['-xf', file, '-C', to],
    ];
  return ['tar', ['-xzf', file, '-C', to]];
}

/** 이 사용자의 앱 폴더에 둔 gh의 자리 */
export const ghHome = (hubHome: string): string =>
  join(hubHome, 'gh', process.platform === 'win32' ? 'gh.exe' : 'gh');

/** 공식 릴리스에서 받아 값이 맞을 때만 앱 폴더에 둔다 (관리자 권한 없이). 잘 끝나면 null, 아니면 까닭 한 줄 */
export async function installGh(hubHome: string, stop: AbortSignal): Promise<string | null> {
  const name = ghAsset(process.platform, process.arch);
  if (!name) return '이 컴퓨터에 맞는 GitHub 로그인 도구가 없어요';
  const dir = join(hubHome, 'gh');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const work = await mkdtemp(join(dir, 'get-'));
  try {
    const limit = AbortSignal.any([stop, AbortSignal.timeout(LIMIT_MS)]);
    const bytes = await fetch(`${FROM}/gh_${VERSION}_${name}`, { signal: limit })
      .then(async (res) => (res.ok ? Buffer.from(await res.arrayBuffer()) : null))
      .catch(() => null);
    if (stop.aborted) return null;
    if (!bytes) return 'GitHub 로그인 도구를 받지 못했어요. 인터넷 연결을 확인해 주세요';
    if (createHash('sha256').update(bytes).digest('hex') !== SUMS[name])
      return '받은 GitHub 로그인 도구가 공식 파일과 달라 쓰지 않았어요';
    const file = join(work, name);
    const out = join(work, 'out');
    await writeFile(file, bytes);
    await mkdir(out);
    const [bin, args] = unpack(file, out);
    await new Promise<void>((resolve, reject) => {
      execFile(bin, [...args], { windowsHide: true }, (e) => (e ? reject(e) : resolve()));
    });
    // Windows의 파일은 바로 bin/, 나머지는 이름이 붙은 폴더 안의 bin/
    const inner = (await readdir(out)).find((n) => n.startsWith('gh_'));
    const fresh = join(work, 'gh');
    const at = ghHome(hubHome);
    const exe = process.platform === 'win32' ? 'gh.exe' : 'gh';
    await copyFile(join(out, inner ?? '', 'bin', exe), fresh);
    await chmod(fresh, 0o700);
    await rename(fresh, at);
    return null;
  } catch (error) {
    console.error(`[github] gh 설치 실패: ${(error as Error).message.slice(0, 300)}`);
    return 'GitHub 로그인 도구를 설치하지 못했어요';
  } finally {
    await rm(work, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
  }
}
