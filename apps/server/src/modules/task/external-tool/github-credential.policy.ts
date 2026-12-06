import type { SecretBox } from '../../platform';
import type { ExternalToolRow } from '../task.tables';
import { ToolSecrets } from './tool-secrets.policy';

// GitHub 자격 (M1, 2026-12-06, docs/MCP.md 9장): GitHub 토큰은 MCP 목록의 GitHub 항목 한 곳에만 넣는다.
// code-github 같은 기능 패키지는 Credentials('github')로 빌려 쓴다. 항목은 주소의 호스트로 알아본다 (표에 추천 키 칸이 없다).
// 머리글 토큰("Bearer <토큰>")이든 OAuth 로그인이든 러너에 싣는 Authorization 값에서 토큰만 꺼낸다. 상태 없음
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳. Query · Service가 쓴다
export class GithubCredential {
  static readonly KIND = 'github';
  /** GitHub 원격 MCP의 호스트 (추천 목록 connector-presets.json의 github 주소) */
  static readonly HOST = 'api.githubcopilot.com';
  /** 주소가 이 앞부분으로 시작하면 GitHub 항목이다 (SQL의 LIKE에 쓴다) */
  static readonly URL_PREFIX = `https://${GithubCredential.HOST}/`;

  /** 그 줄의 토큰 (푼 값, "Bearer " 없이). 넣지 않았으면 null */
  static tokenOf(row: Readonly<ExternalToolRow>, box: SecretBox): string | null {
    const value = ToolSecrets.headers(row, box).Authorization;
    if (!value) return null;
    const token = value.replace(/^Bearer\s+/i, '').trim();
    return token === '' ? null : token;
  }

  /** 넘겨받은 옛 토큰을 머리글 값으로 (추천 항목의 머리글은 Authorization) */
  static headerValueOf(token: string): string {
    return /^Bearer\s+/i.test(token) ? token.trim() : `Bearer ${token.trim()}`;
  }
}
