import { execFile } from 'node:child_process';

const LIMIT_MS = 5 * 60_000;
const TITLE = 'Moda가 일할 폴더를 골라 주세요';
const WINDOWS = [
  '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
  'Add-Type -AssemblyName System.Windows.Forms',
  '$top = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true }',
  `$pick = New-Object System.Windows.Forms.FolderBrowserDialog -Property @{ Description = '${TITLE}' }`,
  "if ($pick.ShowDialog($top) -eq 'OK') { $pick.SelectedPath }",
].join('\n');

/** 운영체제의 폴더 고르기 창을 여는 명령 */
export function pickCommand(platform: NodeJS.Platform): readonly [string, readonly string[]] {
  if (platform === 'darwin')
    return [
      '/usr/bin/osascript',
      ['-e', 'activate', '-e', `POSIX path of (choose folder with prompt "${TITLE}")`],
    ];
  if (platform === 'win32')
    return [
      'powershell.exe',
      ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-Command', WINDOWS],
    ];
  return ['zenity', ['--file-selection', '--directory', `--title=${TITLE}`]];
}

/** 사람이 고른 폴더의 절대 경로. 취소했거나 창을 열지 못하면 null */
export function pickFolder(): Promise<string | null> {
  const [bin, args] = pickCommand(process.platform);
  return new Promise((resolve) => {
    execFile(bin, [...args], { timeout: LIMIT_MS, windowsHide: true }, (error, out) => {
      const path = out.replace(/[\r\n]+$/, '');
      resolve(error || path === '' ? null : path);
    });
  });
}
