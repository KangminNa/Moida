import { randomBytes } from 'node:crypto';
import {
  BaseEntity,
  Jws,
  type PublicJwk,
  SealedSecret,
  type SecretBox,
  TableEntity,
} from '../../platform';
import type { OidcKeyNew, OidcKeyRow } from '../account.tables';

// OIDC 서명 키 하나 (account.oidc_keys, docs/작업장.md 13.7): RS256. 개인 키는 서버 키로 잠근 것만 저장하고,
// 공개 키는 JWKS로 나간다. 처음 쓸 때 하나 만들고 (OidcService), 서버 키를 바꾸면 다시 잠근다
export class OidcKey extends TableEntity<OidcKeyRow, OidcKeyNew> {
  static create(box: SecretBox, now: Date): OidcKey {
    const kid = randomBytes(9).toString('base64url');
    const made = Jws.newKey(kid);
    const sealed = box.seal(made.privatePem);
    return new OidcKey(
      {
        id: BaseEntity.newId(),
        kid,
        private_ciphertext: sealed.ciphertext,
        private_nonce: sealed.nonce,
        public_jwk: made.jwk,
        created_at: now,
      },
      true,
    );
  }

  static restore(row: OidcKeyRow): OidcKey {
    return new OidcKey(row);
  }

  get kid(): string {
    return this.row.kid;
  }

  get jwk(): PublicJwk {
    return this.row.public_jwk as PublicJwk;
  }

  private get sealedKey(): SealedSecret {
    return new SealedSecret(this.row.private_ciphertext, this.row.private_nonce);
  }

  /** 내용에 서명한다 */
  sign(box: SecretBox, payload: Readonly<Record<string, unknown>>): string {
    const pem = box.open(this.sealedKey);
    return Jws.sign(this.kid, pem, payload);
  }

  /** 서버 키 교체: 옛 키로 잠긴 것만 다시 잠근다. 바꿨으면 true */
  reseal(box: SecretBox): boolean {
    const next = box.reseal(this.sealedKey);
    if (!next) return false;
    this.put('private_ciphertext', next.ciphertext);
    this.put('private_nonce', next.nonce);
    return true;
  }
}
