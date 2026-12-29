import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

// 사진을 찍을 브라우저: 이 컴퓨터에 깔린 Chrome, 없으면 Edge (docs/허브.md 5d-3장). 따로 내려받지 않는다

type Env = Readonly<Record<string, string | undefined>>;

/** 찾아볼 자리. 앞의 것이 먼저다 */
export function browserPlaces(platform: NodeJS.Platform, env: Env, home: string): string[] {
  const asked = env.MOIDA_HUB_BROWSER ? [env.MOIDA_HUB_BROWSER] : [];
  if (platform === 'win32') {
    const roots = [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA].filter(
      (r): r is string => Boolean(r),
    );
    const under = (tail: string) => roots.map((root) => `${root}\\${tail}`);
    return [
      ...asked,
      ...under('Google\\Chrome\\Application\\chrome.exe'),
      ...under('Microsoft\\Edge\\Application\\msedge.exe'),
    ];
  }
  if (platform === 'darwin') {
    const under = (app: string) =>
      ['/Applications', join(home, 'Applications')].map(
        (root) => `${root}/${app}.app/Contents/MacOS/${app}`,
      );
    return [...asked, ...under('Google Chrome'), ...under('Microsoft Edge')];
  }
  const names = [
    'google-chrome-stable',
    'google-chrome',
    'chromium',
    'chromium-browser',
    'microsoft-edge',
  ];
  return [...asked, ...names.flatMap((n) => [`/usr/bin/${n}`, `/usr/local/bin/${n}`])];
}

export function browserExe(): string | null {
  return browserPlaces(process.platform, process.env, homedir()).find((p) => existsSync(p)) ?? null;
}
