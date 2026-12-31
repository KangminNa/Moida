import { realpathSync } from 'node:fs';

/**
 * 견주기 위한 실제 경로. 없는 자리면 그대로.
 * realpathSync는 Windows의 줄인 이름(RUNNER~1)과 대소문자를 고치지 않아, 운영체제가 아는 이름을 주는 native로 읽는다
 */
export function realPath(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
}
