import { TableRepository } from '../../platform';
import { quota } from '../search.schema';
import type { QuotaRow } from '../search.tables';
import { Quota } from './quota';
import { type QuotaNumbers, QuotaRules } from './quota.policy';

// search.quota ↔ Quota (공간마다 한 줄)
export class QuotaRepository extends TableRepository<QuotaRow, Quota> {
  protected readonly table = quota;
  protected readonly noun = '횟수 설정';

  protected toEntity(row: QuotaRow): Quota {
    return Quota.restore(row);
  }

  /** 공간의 설정 (잠금). 없으면 기본값으로 연다 (저장 전) */
  async forSpace(spaceId: string, now: Date): Promise<Quota> {
    // 줄이 없을 수 있는 자리라 공간을 advisory 잠금으로 (처음 저장이 둘이어도 하나만 넣는다)
    await this.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`search.quota:${spaceId}`}, 0))`;
    return (await this.findOne({ space_id: spaceId }, { lock: true })) ?? Quota.fresh(spaceId, now);
  }

  /** 공간의 숫자 (잠그지 않음, 줄이 없으면 기본값) */
  async numbers(spaceId: string): Promise<QuotaNumbers> {
    const row = await this.findOne({ space_id: spaceId });
    return row ? row.numbers : QuotaRules.DEFAULTS;
  }
}
