import { createHash, randomBytes } from 'node:crypto';
import { BaseEntity, TableEntity } from '../../platform';
import type { OidcCodeNew, OidcCodeRow } from '../account.tables';
import { OAuthError } from '../device/oauth-error';

/** 코드를 받은 사람 */
type Subject = [OidcCodeRow['subject_kind'], string];

// OIDC 승인 코드 하나 (account.oidc_codes, docs/작업장.md 13.7): 로그인한 관리자 · 회원에게 60초 · 한 번.
// 같은 클라이언트 · 같은 돌아올 주소 · (보냈으면) 맞는 PKCE 확인값으로만 토큰이 된다. 원문은 만든 순간에만 있다
export class OidcCode extends TableEntity<OidcCodeRow, OidcCodeNew> {
  static readonly TTL_MS = 60_000;

  private constructor(
    row: OidcCodeRow | OidcCodeNew,
    fresh: boolean,
    /** 만든 순간에만 있는 원문 (돌아갈 주소에 한 번 실린다) */
    readonly code: string | null,
  ) {
    super(row, fresh);
  }

  static issue(
    fields: {
      spaceId: string;
      clientId: string;
      redirectUri: string;
      nonce: string | null;
      codeChallenge: string | null;
    },
    subject: Subject,
    now: Date,
  ): OidcCode {
    const code = randomBytes(32).toString('base64url');
    return new OidcCode(
      {
        id: BaseEntity.newId(),
        space_id: fields.spaceId,
        code_hash: OidcCode.hash(code),
        client_id: fields.clientId,
        subject_kind: subject[0],
        subject_id: subject[1],
        redirect_uri: fields.redirectUri,
        nonce: fields.nonce,
        code_challenge: fields.codeChallenge,
        expires_at: new Date(now.getTime() + OidcCode.TTL_MS),
        used_at: null,
        created_at: now,
      },
      true,
      code,
    );
  }

  static restore(row: OidcCodeRow): OidcCode {
    return new OidcCode(row, false, null);
  }

  static hash(code: string): string {
    return createHash('sha256').update(code).digest('hex');
  }

  get spaceId(): string {
    return this.row.space_id;
  }

  get subject(): Subject {
    return [this.row.subject_kind, this.row.subject_id];
  }

  get nonce(): string | null {
    return this.row.nonce;
  }

  /** 토큰으로 바꾼다. 틀린 곳이 하나라도 있으면 invalid_grant (어디가 틀렸는지는 알리지 않음) */
  redeem(clientId: string, redirectUri: string, verifier: string | null, now: Date): void {
    const r = this.row;
    const pkce =
      r.code_challenge === null ||
      (verifier !== null &&
        createHash('sha256').update(verifier).digest('base64url') === r.code_challenge);
    const ok =
      !r.used_at &&
      now.getTime() < r.expires_at.getTime() &&
      clientId === r.client_id &&
      redirectUri === r.redirect_uri &&
      pkce;
    if (!ok)
      throw new OAuthError('invalid_grant', '승인 코드가 맞지 않거나, 이미 썼거나, 만료됐어요');
    this.put('used_at', now);
  }
}
