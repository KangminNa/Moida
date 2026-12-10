import { RuleViolation } from '../../platform';

/** 도구의 파일 하나 (MCP tool_keep의 files[]) */
export interface ToolFile {
  path: string;
  text: string;
}

// 프로젝트 도구의 파일 규칙 (2026-12-10 맡기면 끝까지 B): 칸 안에서 만든 작은 스크립트라 글자 파일만, 상대 경로만.
// 러너는 받은 묶음을 다시 거른다 (apps/runner의 ProjectToolBox). 상태 없음
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳. 입력과 엔티티가 쓴다
export class ToolFiles {
  static readonly FILES_MAX = 20;
  static readonly FILE_MAX = 64_000;
  static readonly TOTAL_MAX = 200_000;
  static readonly PATH_MAX = 120;
  private static readonly PATH = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/;

  /** 경로 → 글. 규칙에 어긋나면 RuleViolation */
  static parse(files: readonly ToolFile[]): Record<string, string> {
    if (files.length < 1 || files.length > ToolFiles.FILES_MAX)
      throw new RuleViolation(`도구의 파일은 1~${ToolFiles.FILES_MAX}개예요`);
    const out: Record<string, string> = {};
    let total = 0;
    for (const { path, text } of files) {
      const bad =
        path.length > ToolFiles.PATH_MAX ||
        !ToolFiles.PATH.test(path) ||
        path.split('/').some((p) => p === '.' || p === '..');
      if (bad)
        throw new RuleViolation(
          `쓸 수 없는 경로예요: ${path.slice(0, 120)} (상대 경로, 영문 · 숫자 · . _ -)`,
        );
      if (path in out) throw new RuleViolation(`같은 경로가 두 번 있어요: ${path}`);
      const size = Buffer.byteLength(text, 'utf8');
      if (size > ToolFiles.FILE_MAX)
        throw new RuleViolation(`${path}가 ${ToolFiles.FILE_MAX}바이트를 넘어요`);
      total += size;
      out[path] = text;
    }
    if (total > ToolFiles.TOTAL_MAX)
      throw new RuleViolation(`도구의 파일이 모두 ${ToolFiles.TOTAL_MAX}바이트를 넘어요`);
    return out;
  }

  /** 같은 내용인가 (키 순서와 상관없이) */
  static same(a: unknown, b: Readonly<Record<string, string>>): boolean {
    const left = (a ?? {}) as Record<string, string>;
    const keys = Object.keys(b);
    return Object.keys(left).length === keys.length && keys.every((k) => left[k] === b[k]);
  }
}
