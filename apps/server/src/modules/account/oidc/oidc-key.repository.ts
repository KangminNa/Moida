import { TableRepository } from '../../platform';
import { oidcKeys } from '../account.schema';
import type { OidcKeyRow } from '../account.tables';
import { OidcKey } from './oidc-key';

// account.oidc_keys ↔ OidcKey. 서명은 가장 새 키로, 확인은 모든 키로 (키를 바꿔도 앞의 토큰이 5분 동안 풀린다)
export class OidcKeyRepository extends TableRepository<OidcKeyRow, OidcKey> {
  protected readonly table = oidcKeys;
  protected readonly noun = '서명 키';

  protected toEntity(row: OidcKeyRow): OidcKey {
    return OidcKey.restore(row);
  }

  /** 모든 키, 새것부터 */
  /** 키를 처음 만들 때 둘이 함께 만들지 않게 (줄이 없을 수 있는 자리라 advisory 잠금) */
  async lockCreation(): Promise<void> {
    await this.sql`SELECT pg_advisory_xact_lock(hashtextextended('account.oidc_keys', 0))`;
  }

  all(lock = false): Promise<OidcKey[]> {
    return this.find({}, { order: ['id desc'], lock });
  }
}
