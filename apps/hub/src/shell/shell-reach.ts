import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { FilePaths } from '../files/file-paths';
import type { VerbContext } from '../hands';
import { ShellPolicy } from './shell-policy';
import { gitWords } from './shell-safe';
import { ShellView } from './shell-view';

/** 첫 말이 경로가 아니라 찾을 글 · 식인 것 */
const PATTERN = new Set(['grep', 'egrep', 'fgrep', 'jq', 'sed']);
/** 말이 읽을 파일인 것. echo 같은 것은 파일을 열지 않고, 빌드 · 테스트는 격리가 막는다 */
const OPENS = new Set([
  ...PATTERN,
  ...'ls cat head tail wc stat file du df tree sort cut diff cmp uniq realpath md5sum sha256sum shasum find'.split(
    ' ',
  ),
]);

/**
 * 묻지 않는 명령이 실제로 여는 자리 (docs/허브.md 8f장). ShellWords는 글자만 봐서 저장소에 든 링크(notes.txt → ~/.ssh/id)를 모르고,
 * 보기 명령(rg · git)은 쓰기 권한이 있으면 경로를 보지 않았다. 링크를 풀어 권한 밖이거나 비밀 파일이면 묻는다
 */
// biome-ignore lint/complexity/noStaticOnlyClass: 물음 하나 (ShellGate)
export class ShellReach {
  static leaves(argv: readonly string[], cwd: string, at: Pick<VerbContext, 'allows'>): boolean {
    const program = ShellPolicy.program(argv);
    const git = program === 'git' ? gitWords(argv.slice(1)) : null;
    const base = resolve(cwd, git?.dir ?? '.');
    const view = ShellView.of(git ? ['git', ...git.args] : argv);
    if (view) return view.paths.some((word) => ShellReach.out(resolve(base, word), at, true));
    if (!OPENS.has(program)) return false;
    const words = argv.slice(1).filter((a) => !a.startsWith('-'));
    const given = PATTERN.has(program) && !argv.some((a) => /^-[A-Za-z]*[ef]/.test(a));
    return words
      .slice(given ? 1 : 0)
      .some((word) => ShellReach.out(resolve(base, word), at, false));
  }

  /** 없는 경로: 보기에서는 커밋 이름이거나 밖의 자리, 다른 명령에서는 옵션의 값이다 */
  private static out(path: string, at: Pick<VerbContext, 'allows'>, missing: boolean): boolean {
    let real: string;
    try {
      real = realpathSync(path);
    } catch {
      return missing && !at.allows(path, 'read', 'shell');
    }
    return !at.allows(real, 'read', 'shell') || FilePaths.secret(real);
  }
}
