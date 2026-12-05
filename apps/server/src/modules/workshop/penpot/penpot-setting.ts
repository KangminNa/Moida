import {
  BaseEntity,
  RuleViolation,
  SealedSecret,
  type SecretBox,
  TableEntity,
} from '../../platform';
import type { PenpotSettingNew, PenpotSettingRow } from '../workshop.tables';

// Penpot 연결 설정 (workshop.penpot_settings, docs/작업장.md 13.7): 공간마다 한 줄. 접근 토큰은 관리자가 Penpot에 OIDC로 들어가
// 만든 것이고 서버 키로 잠가서만 둔다 (View에는 채워졌는지만). 주소는 MOIDA_PENPOT_URL이라 여기 없다
export class PenpotSetting extends TableEntity<PenpotSettingRow, PenpotSettingNew> {
  static open(spaceId: string, now: Date): PenpotSetting {
    return new PenpotSetting({ id: BaseEntity.newId(), space_id: spaceId, updated_at: now }, true);
  }

  static restore(row: PenpotSettingRow): PenpotSetting {
    return new PenpotSetting(row);
  }

  private get sealed(): SealedSecret | null {
    const r = this.row;
    return r.token_ciphertext && r.token_nonce
      ? new SealedSecret(r.token_ciphertext, r.token_nonce)
      : null;
  }

  /** 접근 토큰 (없으면 null) */
  token(box: SecretBox): string | null {
    const sealed = this.sealed;
    return sealed ? box.open(sealed) : null;
  }

  /** 토큰 넣기 · 지우기(null). 바꾸면 확인 결과는 지운다 */
  setToken(box: SecretBox, token: string | null, now: Date): void {
    const plain = token?.trim() ?? '';
    if (token !== null && (plain.length < 10 || plain.length > 2000))
      throw new RuleViolation('Penpot 접근 토큰의 모양이 아니에요').because('penpot_token');
    const sealed = plain ? box.seal(plain) : null;
    this.put('token_ciphertext', sealed?.ciphertext ?? null);
    this.put('token_nonce', sealed?.nonce ?? null);
    this.put('profile_email', null);
    this.put('checked_at', null);
    this.put('error', null);
    this.put('updated_at', now);
  }

  /** 연결 확인의 결과: 토큰의 프로필 주소, 실패면 까닭 */
  checked(profileEmail: string | null, error: string | null, now: Date): void {
    this.put('profile_email', profileEmail);
    this.put('error', error === null ? null : error.slice(0, 500));
    this.put('checked_at', now);
  }

  /** Moda 에이전트의 Penpot 접근 토큰 (W3f-0, 연결 전이면 null) */
  modaToken(box: SecretBox): string | null {
    const r = this.row;
    return r.moda_token_ciphertext && r.moda_token_nonce
      ? box.open(new SealedSecret(r.moda_token_ciphertext, r.moda_token_nonce))
      : null;
  }

  /** Moda 에이전트의 Penpot MCP 키 (W3f-1, 연결 전이면 null) */
  modaMcp(box: SecretBox): string | null {
    const r = this.row;
    return r.moda_mcp_ciphertext && r.moda_mcp_nonce
      ? box.open(new SealedSecret(r.moda_mcp_ciphertext, r.moda_mcp_nonce))
      : null;
  }

  /** Moda가 연결됐는가 (프로필이 있다) */
  get modaProfileId(): string | null {
    return this.row.moda_profile_id;
  }

  /**
   * Moda 연결 (서버 브라우저로 로그인해 받은 것): 프로필 · 접근 토큰 · MCP 키를 잠가 둔다. 옛 것은 덮는다.
   * MCP 키가 없으면(옛 Penpot) 연결하지 않는다 (서비스가 먼저 거른다)
   */
  connectModa(
    box: SecretBox,
    got: { profileId: string; token: string; mcpKey: string },
    now: Date,
  ): void {
    const token = box.seal(got.token);
    const mcp = box.seal(got.mcpKey);
    this.put('moda_profile_id', got.profileId);
    this.put('moda_token_ciphertext', token.ciphertext);
    this.put('moda_token_nonce', token.nonce);
    this.put('moda_mcp_ciphertext', mcp.ciphertext);
    this.put('moda_mcp_nonce', mcp.nonce);
    this.modaChecked(null, now);
    this.put('updated_at', now);
  }

  /** Moda 연결 끊기 (Penpot의 계정은 그대로, 다음 맞추기에서 팀에서 빠진다) */
  forgetModa(now: Date): void {
    this.put('moda_profile_id', null);
    this.put('moda_token_ciphertext', null);
    this.put('moda_token_nonce', null);
    this.put('moda_mcp_ciphertext', null);
    this.put('moda_mcp_nonce', null);
    this.put('moda_checked_at', null);
    this.put('moda_error', null);
    this.put('updated_at', now);
  }

  /** Moda 연결 · 확인의 결과 (실패면 까닭) */
  modaChecked(error: string | null, now: Date): void {
    this.put('moda_error', error === null ? null : error.slice(0, 500));
    this.put('moda_checked_at', now);
  }

  /** 서버 키 교체: 옛 키로 잠긴 것만 다시 잠근다. 바꿨으면 true */
  reseal(box: SecretBox): boolean {
    let changed = false;
    for (const [c, n] of PenpotSetting.SEALED) {
      const r = this.row;
      const cipher = r[c];
      const nonce = r[n];
      const next = cipher && nonce ? box.reseal(new SealedSecret(cipher, nonce)) : null;
      if (!next) continue;
      this.put(c, next.ciphertext);
      this.put(n, next.nonce);
      changed = true;
    }
    return changed;
  }

  /** 잠근 칸들 [암호문, nonce] */
  private static readonly SEALED = [
    ['token_ciphertext', 'token_nonce'],
    ['moda_token_ciphertext', 'moda_token_nonce'],
    ['moda_mcp_ciphertext', 'moda_mcp_nonce'],
  ] as const;
}
