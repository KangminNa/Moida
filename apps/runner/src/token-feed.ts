import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import { ExternalMcp } from './external-mcp';

// Moida 앱 안의 러너 (M2 2026-12-20, docs/허브.md 5h): 앱의 로그인 토큰은 1시간마다 바뀐다.
// 앱(허브 core)이 표준 입력으로 "token <값>" 줄을 보내고, 바뀔 때마다 다시 보낸다. 러너는 부를 때마다 마지막 값을 쓴다.
// 토큰을 파일 · 환경 변수에 남기지 않는다 (환경 변수는 자식 AI CLI에 물려진다).
// 앱의 로컬 MCP(M3, docs/허브.md 5j)도 같은 길로: "local <주소> <비밀>" 줄. 앱이 켤 때마다 새 포트 · 비밀이다
export class TokenFeed {
  private value = '';
  private pc: { url: string; secret: string } | null = null;

  private constructor() {}

  /** 첫 토큰이 올 때까지 기다린다. 입력이 닫히면 null */
  static read(input: Readable): Promise<TokenFeed | null> {
    const feed = new TokenFeed();
    return new Promise((resolve) => {
      const lines = createInterface({ input });
      lines.on('line', (line) => {
        const local = TokenFeed.localOf(line);
        if (local !== null) feed.pc = local;
        const token = TokenFeed.tokenOf(line);
        if (token === null) return;
        const first = feed.value === '';
        feed.value = token;
        if (first) resolve(feed);
      });
      lines.on('close', () => {
        if (feed.value === '') resolve(null);
      });
    });
  }

  /** "token <값>" 줄의 값 (빈 값 · 다른 줄은 null) */
  static tokenOf(line: string): string | null {
    const match = /^token (\S+)$/.exec(line.trim());
    return match?.[1] ?? null;
  }

  /** "local http://127.0.0.1:<포트>/mcp <비밀>" 줄 (이 컴퓨터의 주소만). 다른 줄은 null */
  static localOf(line: string): { url: string; secret: string } | null {
    const match = /^local (http:\/\/127\.0\.0\.1:\d{1,5}\/mcp) ([A-Za-z0-9_-]{32,128})$/.exec(
      line.trim(),
    );
    return match?.[1] && match[2] ? { url: match[1], secret: match[2] } : null;
  }

  get current(): string {
    return this.value;
  }

  /** 이 일에 붙일 앱의 로컬 MCP (x-pc). 앱이 아직 알리지 않았으면 null */
  pcFor(taskId: string): ExternalMcp | null {
    return this.pc === null ? null : ExternalMcp.pc(this.pc.url, this.pc.secret, taskId);
  }
}
