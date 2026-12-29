import type { Git } from '../workspace/git';
import type { CodeFiles } from './code-files';
import { CodeLines } from './code-lines';
import type { CodeChange, CodeRepo } from './code-repo';

export const CODE_LOOKS = ['changes', 'lines', 'tree', 'find', 'read'] as const;

/** 앱 화면이 작업의 폴더에서 볼 것 하나 */
export interface CodeLook {
  readonly what: (typeof CODE_LOOKS)[number];
  /** lines · read는 파일, tree는 폴더(비면 맨 위), find는 이름의 글자 */
  readonly path: string;
}

type Answer = Readonly<Record<string, unknown>>;

// 앱 화면이 보는 코드 (docs/허브.md 5d-2장). 읽기만 한다: 저장 · 되돌리기는 웹의 코드 화면(5o장)에서, 커밋 · PR은 ship/ (5d-4장)
export class CodeLooker {
  /** 새 파일의 줄 수를 세어 주는 만큼 */
  private static readonly COUNTED = 40;
  private static readonly COMMITS = 20;

  constructor(
    private readonly git: Git,
    private readonly files: CodeFiles,
    private readonly repo: CodeRepo,
  ) {}

  /** since: 견줄 커밋(사본을 시작한 커밋). 없으면 마지막 커밋 */
  async see({ what, path }: CodeLook, since: string | null): Promise<Answer> {
    switch (what) {
      case 'changes':
        return this.changes(since);
      case 'lines':
        return { ...(await new CodeLines(this.git, this.files, this.repo).of(path, since)) };
      case 'tree':
        return { ...(await this.files.list(path)) };
      case 'find':
        return { ...(await this.files.find(path)) };
      case 'read':
        return { ...(await this.files.read(path)) };
    }
  }

  private async changes(since: string | null): Promise<Answer> {
    const found = await this.repo.list(since);
    let left = CodeLooker.COUNTED;
    const files = await Promise.all(
      found.files.map((f) =>
        f.kind === 'added' && f.plus === null && !f.secret && left-- > 0 ? this.counted(f) : f,
      ),
    );
    return { ...found, files, commits: since === null ? null : await this.commits(since) };
  }

  private async counted(file: CodeChange): Promise<CodeChange> {
    const { text } = await this.files.read(file.path);
    return text === null ? file : { ...file, plus: CodeLines.rows(text).length, minus: 0 };
  }

  private async commits(since: string): Promise<string[]> {
    const how = ['--format=%s', `--max-count=${CodeLooker.COMMITS}`, `${since}..HEAD`, '--'];
    const out = await this.git.ask(this.files.dir, ['log', ...how]);
    return (out ?? '').split('\n').filter((s) => s !== '');
  }
}
