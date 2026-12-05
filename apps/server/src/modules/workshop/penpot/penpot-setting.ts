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

  /** 서버 키 교체: 옛 키로 잠긴 것만 다시 잠근다. 바꿨으면 true */
  reseal(box: SecretBox): boolean {
    const sealed = this.sealed;
    const next = sealed ? box.reseal(sealed) : null;
    if (!next) return false;
    this.put('token_ciphertext', next.ciphertext);
    this.put('token_nonce', next.nonce);
    return true;
  }
}
