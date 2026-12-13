import { RuleViolation, SealedSecret, type SecretBox } from '../../platform';
import type { ExternalToolRow } from '../task.tables';
import { LocalMcp } from './local-mcp.policy';
import { OAuthGrant } from './oauth-grant.policy';

/** 서버 키로 잠근 칸의 짝 (값 · nonce) */
const PAIRS = [
  ['secret', 'nonce'],
  ['token', 'token_nonce'],
  ['oauth_client_secret', 'oauth_client_nonce'],
  ['env', 'env_nonce'],
] as const;

// 커넥터 한 줄의 잠근 칸을 푸는 곳 · 다시 잠그는 곳 (ExternalTool이 부른다, 2026-12-05 엔티티가 300줄을 넘지 않게 나눔).
// 머리글의 토큰 · OAuth 토큰 묶음 · 클라이언트 비밀값 · 로컬 커넥터의 환경 변수. 푼 값은 러너에게 가는 일에만 싣는다 (jobView)
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳. ExternalTool이 쓴다
export class ToolSecrets {
  static readonly SECRET_MAX = 4000;

  /** 토큰의 값 검사 (봉인 전에) */
  static secretOf(value: string): string {
    if (value.length < 1 || value.length > ToolSecrets.SECRET_MAX || /[\r\n]/.test(value))
      throw new RuleViolation(`토큰은 한 줄, ${ToolSecrets.SECRET_MAX}자까지예요`);
    return value;
  }

  /** 지금 키로 다시 잠근 칸 (이미 지금 키면 빈 객체) */
  static resealed(row: Readonly<ExternalToolRow>, box: SecretBox): Partial<ExternalToolRow> {
    const changed: Partial<Record<keyof ExternalToolRow, Buffer>> = {};
    for (const [c, n] of PAIRS) {
      const [value, nonce] = [row[c], row[n]];
      const again = value && nonce ? box.reseal(new SealedSecret(value, nonce)) : null;
      if (!again) continue;
      changed[c] = again.ciphertext;
      changed[n] = again.nonce;
    }
    return changed as Partial<ExternalToolRow>;
  }

  /** 러너에 싣는 머리글 (푼 값). OAuth면 접근 토큰을 Bearer로 */
  static headers(row: Readonly<ExternalToolRow>, box: SecretBox): Record<string, string> {
    if (row.auth === 'oauth') {
      const bundle = ToolSecrets.open(row.token, row.token_nonce, box);
      return bundle === null ? {} : { Authorization: `Bearer ${OAuthGrant.accessOf(bundle)}` };
    }
    const header = row.header_name;
    const value = header ? ToolSecrets.open(row.secret, row.nonce, box) : null;
    return header && value ? { [header]: ToolSecrets.withScheme(header, value) } : {};
  }

  /**
   * Authorization에 토큰만 넣었으면(방식 없이, 띄어쓰기 없음) Bearer를 붙여 보낸다 (2026-12-06: GitHub 토큰을 그대로 붙여 넣으면
   * 401이던 것). "Bearer x" · "token x"처럼 방식이 있으면 그대로. 저장된 값은 바꾸지 않는다
   */
  static withScheme(header: string, value: string): string {
    const trimmed = value.trim();
    return header.toLowerCase() === 'authorization' && !/\s/.test(trimmed)
      ? `Bearer ${trimmed}`
      : value;
  }

  /** 로컬(npm) 커넥터면 푼 환경 변수, 원격이면 null */
  static env(row: Readonly<ExternalToolRow>, box: SecretBox): Record<string, string> | null {
    if (row.transport !== 'stdio') return null;
    return LocalMcp.envOf(ToolSecrets.open(row.env, row.env_nonce, box));
  }

  private static open(value: Buffer | null, nonce: Buffer | null, box: SecretBox): string | null {
    return value && nonce ? box.open(new SealedSecret(value, nonce)) : null;
  }
}
