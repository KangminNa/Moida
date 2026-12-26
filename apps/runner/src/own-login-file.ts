import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';

/**
 * 이 컴퓨터 사람의 로그인 파일 (Codex 로그인 2026-12-26, docs/허브.md 처음 준비): 쓸 때마다 바뀌는 로그인이라 환경 변수로
 * 받지 않고, 일마다 새로 읽고 CLI가 바꾼 것을 그 자리에 되돌려 쓴다. 서버로 보내지 않는다
 */
export class OwnLoginFile {
  private static readonly MAX = 64 * 1024;

  constructor(private readonly file: string) {}

  /** 로그인하지 않았으면 null */
  read(): string | null {
    try {
      const text = readFileSync(this.file, 'utf8');
      return text.trim() !== '' && text.length <= OwnLoginFile.MAX ? text : null;
    } catch {
      return null;
    }
  }

  /**
   * 일하는 동안 바뀐 로그인을 저장한다. 그사이 사람이 로그아웃했거나 다시 로그인했으면 그것이 이기고,
   * 다른 계정의 것은 받지 않는다 (파일은 AI가 도는 자리에 있었다). 저장했으면 true
   */
  replace(before: string, after: string): boolean {
    if (after.length > OwnLoginFile.MAX || this.read() !== before) return false;
    const account = OwnLoginFile.accountOf(after);
    if (account === null || account !== OwnLoginFile.accountOf(before)) return false;
    const fresh = `${this.file}.new`;
    rmSync(fresh, { force: true });
    writeFileSync(fresh, after, { mode: 0o600 });
    renameSync(fresh, this.file);
    return true;
  }

  /** auth.json에 적힌 계정. 계정이 적히지 않은 로그인은 빈 글, 읽지 못하면 null */
  private static accountOf(text: string): string | null {
    try {
      const { tokens } = JSON.parse(text) as { tokens?: { account_id?: unknown } };
      return tokens ? String(tokens.account_id ?? '') : null;
    } catch {
      return null;
    }
  }
}
