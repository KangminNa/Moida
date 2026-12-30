import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

/** git 폴더 안의 이 파일은 설정을 읽을 다른 폴더를 가리킨다. 사본(worktree)에만 있어야 한다 */
export const COMMON = 'commondir';

/**
 * 이 폴더의 저장소가 설정을 엉뚱한 곳에서 읽는가. 격리 안의 테스트는 .git/config를 고치지 못하지만, 없던 commondir을 만들면
 * 자기가 쓴 설정을 읽게 할 수 있다 (Linux의 격리는 아직 없는 파일을 막지 못한다). 그 설정의 프로그램은 격리 밖에서 돈다
 */
export function strayCommon(cwd: string): boolean {
  for (let at = resolve(cwd); ; at = dirname(at)) {
    const git = join(at, '.git');
    const kind = statSync(git, { throwIfNoEntry: false });
    if (kind?.isDirectory()) return existsSync(join(git, COMMON));
    if (kind) return strayOwn(at, git);
    if (dirname(at) === at) return false;
  }
}

function strayOwn(top: string, file: string): boolean {
  const to = /^gitdir: (.+?)\s*$/.exec(readFileSync(file, 'utf8'))?.[1];
  const own = to && resolve(top, to);
  if (!own || !existsSync(join(own, COMMON))) return false;
  if (basename(dirname(own)) !== 'worktrees') return true;
  try {
    const common = resolve(own, readFileSync(join(own, COMMON), 'utf8').trim());
    return realpathSync(common) !== realpathSync(dirname(dirname(own)));
  } catch {
    return true;
  }
}

/** 이 경로가 안에 따로 든 저장소인가. 커밋에 담으려 하면 git이 그 안에서 한 번 더 돌고, 그 설정이 부르는 프로그램도 돈다 */
export function embedded(top: string, path: string): boolean {
  return existsSync(join(top, path, '.git'));
}
