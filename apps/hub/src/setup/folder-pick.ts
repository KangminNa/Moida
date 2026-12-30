import { execFile } from 'node:child_process';

const LIMIT_MS = 5 * 60_000;
/** 창에 적는 글. 명령에 그대로 들어가므로 여기 적은 것만 쓴다 */
const TITLES = {
  work: 'Moda가 일할 폴더를 골라 주세요',
  code: '저장소를 받을 폴더를 골라 주세요',
} as const;
type PickFor = keyof typeof TITLES;
const windows = (title: string) =>
  [
    '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
    'Add-Type -AssemblyName System.Windows.Forms',
    '$top = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true }',
    `$pick = New-Object System.Windows.Forms.FolderBrowserDialog -Property @{ Description = '${title}' }`,
    "if ($pick.ShowDialog($top) -eq 'OK') { $pick.SelectedPath }",
  ].join('\n');

/** 운영체제의 폴더 고르기 창을 여는 명령 */
export function pickCommand(
  platform: NodeJS.Platform,
  what: PickFor = 'work',
): readonly [string, readonly string[]] {
  const title = TITLES[what];
  if (platform === 'darwin')
    return [
      '/usr/bin/osascript',
      ['-e', 'activate', '-e', `POSIX path of (choose folder with prompt "${title}")`],
    ];
  if (platform === 'win32')
    return [
      'powershell.exe',
      ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-Command', windows(title)],
    ];
  return ['zenity', ['--file-selection', '--directory', `--title=${title}`]];
}

/** 사람이 고른 폴더의 절대 경로. 취소했거나 창을 열지 못하면 null */
export function pickFolder(what: PickFor = 'work'): Promise<string | null> {
  const [bin, args] = pickCommand(process.platform, what);
  return new Promise((resolve) => {
    execFile(bin, [...args], { timeout: LIMIT_MS, windowsHide: true }, (error, out) => {
      const path = out.replace(/[\r\n]+$/, '');
      resolve(error || path === '' ? null : path);
    });
  });
}
