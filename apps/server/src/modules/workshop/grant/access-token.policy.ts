import { createHash, randomBytes } from 'node:crypto';

// 초대 · 참여 링크의 토큰 (docs/작업장.md 12.2): 원문은 만든 순간의 응답 · 메일에만, DB에는 sha256만
export class AccessToken {
  private constructor(
    readonly token: string,
    readonly hash: string,
  ) {}

  static make(): AccessToken {
    const token = randomBytes(32).toString('base64url');
    return new AccessToken(token, AccessToken.hashOf(token));
  }

  static hashOf(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }
}
