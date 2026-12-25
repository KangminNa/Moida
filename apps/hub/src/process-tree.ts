import { type ChildProcess, spawn } from 'node:child_process';

// 명령을 자식까지 함께 끄기 (2026-12-25). `npm run dev`처럼 자식을 띄우는 명령은 맨 위 프로세스만 끄면 서버가 남는다.
// 띄울 때 무리를 따로 만들고(OWN_GROUP) 끌 때 무리째 끈다. Windows에는 무리가 없어 taskkill로 나무째 끈다

/** spawn의 detached: 이 명령과 자식을 한 무리로 */
export const OWN_GROUP = process.platform !== 'win32';

export function killTree(child: ChildProcess, signal: NodeJS.Signals): void {
  if (child.pid === undefined) return;
  if (process.platform === 'win32') {
    const pid = String(child.pid);
    spawn('taskkill', ['/pid', pid, '/T', '/F'], { windowsHide: true }).on('error', () => {});
    return;
  }
  try {
    process.kill(-child.pid, signal);
  } catch {
    // 이미 다 끝난 무리
  }
}
