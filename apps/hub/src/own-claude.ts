import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** 앱의 "내 Claude 로그인" (core → 앱 claude). 토큰은 화면으로 돌려보내지 않는다 */
export interface OwnClaudeView {
  readonly on: boolean;
  readonly error: string | null;
}

// 이 컴퓨터 사람의 Claude 구독 (O5a, docs/팀.md): 공식 명령 `claude setup-token`이 준 토큰을 앱 안의 Moda만 쓴다.
// 팀원의 Moda는 관리자의 구독을 쓰지 못하므로(원칙 9) 이것이 있어야 돈다. 관리자는 없어도 서버의 로그인으로 돈다.
// 이 컴퓨터의 사용자만 읽는 파일에 두고 서버로 보내지 않는다. 러너에는 환경 변수로만 넘긴다. 로그아웃하면 지운다
export class OwnClaude {
  static readonly ENV = 'CLAUDE_CODE_OAUTH_TOKEN';
  private static readonly SHAPE = /^sk-ant-oat\d{2}-[A-Za-z0-9_-]{20,400}$/;
  private saved: string | null;
  private error: string | null = null;

  constructor(private readonly file: string) {
    this.saved = this.read();
  }

  env(): NodeJS.ProcessEnv {
    return this.saved ? { [OwnClaude.ENV]: this.saved } : {};
  }

  /** 바뀌었으면 true. 모양이 다르면 앞의 것을 그대로 두고 까닭을 남긴다. null이면 지운다 */
  set(token: string | null): boolean {
    this.error = null;
    // 터미널에서 옮기면 줄이 나뉘어 붙기도 한다
    const next = token?.replace(/\s+/g, '') ?? null;
    if (next !== null && !OwnClaude.SHAPE.test(next)) {
      this.error = 'claude setup-token이 준 토큰이 아니에요';
      return false;
    }
    if (next === this.saved) return false;
    if (next === null) rmSync(this.file, { force: true });
    else {
      mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
      rmSync(`${this.file}.tmp`, { force: true });
      writeFileSync(`${this.file}.tmp`, JSON.stringify({ token: next }), { mode: 0o600 });
      renameSync(`${this.file}.tmp`, this.file);
    }
    this.saved = next;
    return true;
  }

  view(): OwnClaudeView {
    return { on: this.saved !== null, error: this.error };
  }

  private read(): string | null {
    try {
      const { token } = JSON.parse(readFileSync(this.file, 'utf8')) as { token?: unknown };
      return typeof token === 'string' && OwnClaude.SHAPE.test(token) ? token : null;
    } catch {
      return null;
    }
  }
}
