import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';

// Moida 앱 안의 러너 (M2 2026-12-20, docs/허브.md 5h): 앱의 로그인 토큰은 1시간마다 바뀐다.
// 앱(허브 core)이 표준 입력으로 "token <값>" 줄을 보내고, 바뀔 때마다 다시 보낸다. 러너는 부를 때마다 마지막 값을 쓴다.
// 토큰을 파일 · 환경 변수에 남기지 않는다 (환경 변수는 자식 AI CLI에 물려진다)
export class TokenFeed {
  private value = '';

  private constructor() {}

  /** 첫 토큰이 올 때까지 기다린다. 입력이 닫히면 null */
  static read(input: Readable): Promise<TokenFeed | null> {
    const feed = new TokenFeed();
    return new Promise((resolve) => {
      const lines = createInterface({ input });
      lines.on('line', (line) => {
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

  get current(): string {
    return this.value;
  }
}
