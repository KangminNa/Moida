import type { Git } from '../workspace/git';
import type { CodeRefusal } from './code-error';
import type { CodeFiles } from './code-files';
import type { CodeRepo } from './code-repo';

/** 화면의 한 줄. gap은 사이에 바뀌지 않은 줄이 빠진 자리 */
export interface CodeLine {
  readonly kind: 'same' | 'add' | 'cut' | 'gap';
  /** 지금 파일의 줄 번호. 지운 줄이면 앞 파일의 것 */
  readonly at: number | null;
  readonly text: string;
}

export interface CodeLinesView {
  readonly lines: readonly CodeLine[];
  /** 길어서 앞부분만 보냈다 */
  readonly more: boolean;
  /** 보이지 못하는 까닭 */
  readonly why: CodeRefusal | null;
}

// 앱 화면의 "바뀐 줄" (docs/허브.md 5d-2장): 파일 하나에서 바뀐 줄과 그 둘레 세 줄.
// 볼 수 있는 파일인지는 앞뒤 내용(CodeRepo.pair)이 먼저 거른다: 비밀 파일 · 폴더 밖 · 글이 아닌 것
export class CodeLines {
  static readonly MAX = 1_500;
  private static readonly WIDE = 500;
  private static readonly HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

  constructor(
    private readonly git: Git,
    private readonly files: CodeFiles,
    private readonly repo: CodeRepo,
  ) {}

  async of(path: string, since: string | null): Promise<CodeLinesView> {
    const { before, after } = await this.repo.pair(path, since);
    for (const { why } of [after, before])
      if (why !== null && why !== 'missing') return { lines: [], more: false, why };
    if (before.text === null && after.text === null)
      return { lines: [], more: false, why: 'not_found' };
    const base = await this.repo.base(since);
    const both = before.text !== null && after.text !== null;
    const found = both ? CodeLines.read(await this.diff(path, base)) : [];
    // 새 파일 · 지운 파일 · git에서만 뺀 파일은 git이 견주지 않는다: 앞은 모두 지운 줄, 뒤는 모두 더한 줄
    const lines =
      found.length > 0 || before.text === after.text
        ? found
        : [...CodeLines.whole('cut', before.text), ...CodeLines.whole('add', after.text)];
    return { lines: lines.slice(0, CodeLines.MAX), more: lines.length > CodeLines.MAX, why: null };
  }

  private diff(path: string, base: string): Promise<string> {
    const plain = ['--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', '--relative'];
    return this.git.run(this.files.dir, [
      'diff',
      ...plain,
      '--unified=3',
      base,
      '--',
      `:(literal)${path}`,
    ]);
  }

  private static read(diff: string): CodeLine[] {
    const lines: CodeLine[] = [];
    let [was, now, inside] = [0, 0, false];
    for (const row of diff.split('\n')) {
      const hunk = CodeLines.HUNK.exec(row);
      if (hunk) {
        [was, now] = [Number(hunk[1]), Number(hunk[2])];
        if (inside || now > 1) lines.push({ kind: 'gap', at: null, text: '' });
        inside = true;
        continue;
      }
      if (!inside) continue;
      const text = CodeLines.cut(row.slice(1));
      if (row.startsWith('+')) lines.push({ kind: 'add', at: now++, text });
      if (row.startsWith('-')) lines.push({ kind: 'cut', at: was++, text });
      if (!row.startsWith(' ')) continue;
      lines.push({ kind: 'same', at: now++, text });
      was += 1;
    }
    return lines;
  }

  private static whole(kind: 'add' | 'cut', text: string | null): CodeLine[] {
    return CodeLines.rows(text ?? '').map((row, i) => ({
      kind,
      at: i + 1,
      text: CodeLines.cut(row),
    }));
  }

  /** 글의 줄들. 끝의 줄바꿈은 줄로 세지 않는다 */
  static rows(text: string): string[] {
    if (text === '') return [];
    const rows = text.split('\n');
    return rows.at(-1) === '' ? rows.slice(0, -1) : rows;
  }

  private static cut(row: string): string {
    const text = row.replace(/\r$/, '');
    return text.length > CodeLines.WIDE ? `${text.slice(0, CodeLines.WIDE)}…` : text;
  }
}
