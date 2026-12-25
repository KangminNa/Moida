import { resolve, sep } from 'node:path';
import { FilePaths } from '../files/file-paths';

/** 명령의 말이 폴더 안의 것인가를 글자로만 본다 (ShellSafe · ShellDev). 링크를 따라가지 않는다: 가두는 것이 아니라 물을지 정한다 */
export class ShellWords {
  private readonly root: string;

  constructor(cwd: string) {
    this.root = resolve(cwd);
  }

  /** 이 폴더 안이고 비밀 파일이 아니다. 경로가 아닌 말(이름 · 무늬)은 폴더 안의 이름으로 읽힌다 */
  near(word: string): boolean {
    const at = resolve(this.root, word);
    const inside = at === this.root || at.startsWith(this.root === sep ? sep : this.root + sep);
    return inside && !FilePaths.secret(word) && !FilePaths.secret(at);
  }

  /** 옵션은 flags에 맞고 나머지는 모두 폴더 안. pattern이면 첫 말은 찾을 글이라 보지 않는다 */
  only(args: readonly string[], flags: RegExp, pattern = false): boolean {
    let skip = pattern;
    return args.every((a) => {
      if (a.startsWith('-') && a !== '-') return flags.test(a);
      if (!skip) return this.near(a);
      skip = false;
      return true;
    });
  }

  /** 도구에 넘기는 인자: 말과 --옵션=값이 모두 폴더 안이고 바깥 주소가 없다 */
  args(args: readonly string[]): boolean {
    return args.every(
      (a) =>
        !/:\/\/(?!(localhost|127\.0\.0\.1)([:/]|$))/.test(a) &&
        this.near(a.startsWith('-') ? a.slice(a.indexOf('=') + 1) : a),
    );
  }
}
