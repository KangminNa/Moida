import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

// 이 컴퓨터 사람의 Codex 로그인 (2026-12-26, docs/허브.md 처음 준비): `codex login`이 남긴 auth.json을 앱 안의 Moda만 쓴다.
// 갱신 토큰이 쓸 때마다 바뀌어, 러너에는 값 대신 파일의 자리를 알리고 러너가 바뀐 것을 그 파일에 되돌려 쓴다
// (runner/own-login-file.ts). 그래서 여기서도 값을 들고 있지 않고 늘 파일을 본다. 서버와 화면으로는 보내지 않는다
export class OwnCodex {
  static readonly ENV = 'MOIDA_CODEX_AUTH_FILE';
  private static readonly MAX = 64 * 1024;

  constructor(private readonly file: string) {}

  get on(): boolean {
    try {
      return OwnCodex.usable(readFileSync(this.file, 'utf8'));
    } catch {
      return false;
    }
  }

  env(): NodeJS.ProcessEnv {
    return this.on ? { [OwnCodex.ENV]: this.file } : {};
  }

  /** null이면 지운다. 로그인이 아닌 글이면 앞의 것을 그대로 두고 false */
  set(auth: string | null): boolean {
    if (auth === null) {
      rmSync(this.file, { force: true });
      return true;
    }
    if (!OwnCodex.usable(auth)) return false;
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    rmSync(`${this.file}.tmp`, { force: true });
    writeFileSync(`${this.file}.tmp`, auth, { mode: 0o600 });
    renameSync(`${this.file}.tmp`, this.file);
    return true;
  }

  private static usable(auth: string): boolean {
    if (auth.length > OwnCodex.MAX) return false;
    try {
      const { tokens } = JSON.parse(auth) as { tokens?: { refresh_token?: unknown } | null };
      return typeof tokens?.refresh_token === 'string' && tokens.refresh_token !== '';
    } catch {
      return false;
    }
  }
}
