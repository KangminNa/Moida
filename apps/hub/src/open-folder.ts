import { execFile } from 'node:child_process';
import { statSync } from 'node:fs';
import { isAbsolute } from 'node:path';

/** 파일 탐색기에서 폴더를 보이는 명령. macOS는 열지 않고 찾아만 준다: .app도 폴더라 열면 실행된다 */
export function folderCommand(
  platform: NodeJS.Platform,
  path: string,
): readonly [string, readonly string[]] {
  if (platform === 'darwin') return ['/usr/bin/open', ['-R', path]];
  if (platform === 'win32') return ['explorer.exe', [path.replaceAll('/', '\\')]];
  return ['xdg-open', [path]];
}

/** 이 컴퓨터의 폴더를 파일 탐색기로. 폴더가 아니거나 네트워크 주소면 하지 않는다 */
export function openFolder(path: string): void {
  if (!isAbsolute(path) || /^[\\/]{2}/.test(path)) return;
  if (!statSync(path, { throwIfNoEntry: false })?.isDirectory()) return;
  const [bin, args] = folderCommand(process.platform, path);
  // explorer.exe는 열고도 1로 끝난다
  execFile(bin, [...args], () => {});
}
