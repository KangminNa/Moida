import { createHash } from 'node:crypto';
import { type CodeRefusal } from './code-error';

/** 파일 한쪽의 내용. text가 null이면 why가 까닭 (missing이면 그쪽에 없는 파일) */
export interface CodeSide {
  readonly text: string | null;
  readonly sha: string | null;
  readonly why: CodeRefusal | 'missing' | null;
}

// 편집기가 여는 글 (O3 2026-12-22, docs/허브.md 5o). UTF-8 글만, 256KB까지
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 규칙 한 곳 (읽기 · 저장이 같은 규칙을 쓴다)
export class CodeText {
  static readonly MAX = 256 * 1024;
  /** 편집기가 줄로 나누는 자리 (CodeMirror와 같다) */
  private static readonly BREAK = /\r\n|\r|\n/;

  static none(why: CodeSide['why']): CodeSide {
    return { text: null, sha: null, why };
  }

  static side(bytes: Buffer): CodeSide {
    const sha = CodeText.sha(bytes);
    if (bytes.length > CodeText.MAX) return { text: null, sha, why: 'too_large' };
    const text = CodeText.decode(bytes);
    return text === null ? { text: null, sha, why: 'not_text' } : { text, sha, why: null };
  }

  /** UTF-8 글이면 그 글 (BOM도 글자로 남긴다), 아니면 null */
  static decode(bytes: Buffer): string | null {
    if (bytes.includes(0)) return null;
    try {
      return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
      return null;
    }
  }

  static sha(bytes: Buffer): string {
    return createHash('sha256').update(bytes).digest('hex');
  }

  /**
   * 편집기는 줄바꿈을 모두 \n으로 돌려준다. 고치지 않은 앞뒤 줄은 원래 줄바꿈을 그대로 두고,
   * 고친 줄은 그 파일에 많은 줄바꿈으로 적는다 (CRLF 파일이 통째로 바뀐 것으로 보이지 않게)
   */
  static keepBreaks(before: string, after: string): string {
    const was = before.split(CodeText.BREAK);
    const breaks = before.match(new RegExp(CodeText.BREAK, 'g')) ?? [];
    const now = after.split(CodeText.BREAK);
    const usual = CodeText.usual(breaks);
    const most = Math.min(was.length, now.length);
    let head = 0;
    while (head < most && was[head] === now[head]) head += 1;
    let tail = 0;
    while (tail < most - head && was[was.length - 1 - tail] === now[now.length - 1 - tail])
      tail += 1;
    const shift = was.length - now.length;
    return now
      .map((line, i) => {
        if (i === now.length - 1) return line;
        if (i < head) return line + (breaks[i] ?? usual);
        if (i >= now.length - tail) return line + (breaks[i + shift] ?? usual);
        return line + usual;
      })
      .join('');
  }

  private static usual(breaks: readonly string[]): string {
    const count = (b: string) => breaks.filter((x) => x === b).length;
    const [crlf, cr, lf] = [count('\r\n'), count('\r'), count('\n')];
    if (crlf > lf && crlf >= cr) return '\r\n';
    return cr > lf ? '\r' : '\n';
  }
}
