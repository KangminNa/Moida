import { TableRepository } from '../../platform';
import { oidcCodes } from '../account.schema';
import type { OidcCodeRow } from '../account.tables';
import { OidcCode } from './oidc-code';

// account.oidc_codes ↔ OidcCode. 코드는 해시로 찾고 잠근다 (같은 코드로 두 번 바꾸지 못하게)
export class OidcCodeRepository extends TableRepository<OidcCodeRow, OidcCode> {
  protected readonly table = oidcCodes;
  protected readonly noun = '승인 코드';

  protected toEntity(row: OidcCodeRow): OidcCode {
    return OidcCode.restore(row);
  }

  lockByCode(code: string): Promise<OidcCode | null> {
    return this.findOne({ code_hash: OidcCode.hash(code) }, { lock: true });
  }

  /** 하루 지난 코드를 지운다 (쓰거나 만료된 코드는 쓸모가 없다) */
  async purge(before: Date): Promise<void> {
    await this.sql`DELETE FROM account.oidc_codes WHERE expires_at < ${before}`;
  }
}
