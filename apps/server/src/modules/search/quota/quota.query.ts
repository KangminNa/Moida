import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, ReaderActor } from '../../platform';
import { QuotaLeftView } from '../query/search.view';
import { quota } from '../search.schema';
import { Quota } from './quota';
import { type QuotaNumbers, QuotaRules } from './quota.policy';
import type { QuotaView } from './quota.view';
import { UseRepository } from './use.repository';

// 횟수 읽기 (docs/검색.md 13b): 관리자는 설정, 가입한 사람은 남은 횟수
@Injectable()
export class QuotaQuery extends BaseQuery {
  /** 설정 (관리자만). 줄이 없으면 기본값 · version 0 */
  async settings(actor: Actor): Promise<QuotaView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const row = await this.row(quota, { space_id: spaceId });
    return (row ? Quota.restore(row) : Quota.fresh(spaceId, new Date())).view();
  }

  /** 가입한 사람의 남은 횟수 */
  async left(actor: Actor): Promise<QuotaLeftView> {
    const me = ReaderActor.require(actor);
    const now = new Date();
    const n = await this.numbers(me.readerSpaceId);
    const left = QuotaRules.left(n, await new UseRepository(this.sql).counts(me.id, now));
    return new QuotaLeftView(left.freeLeft, left.weekLeft, QuotaRules.resetsAt(now));
  }

  /** 공간의 숫자 (줄이 없으면 기본값). 검색 흐름이 같은 값을 쓴다 */
  async numbers(spaceId: string): Promise<QuotaNumbers> {
    const row = await this.row(quota, { space_id: spaceId });
    return row ? Quota.restore(row).numbers : QuotaRules.DEFAULTS;
  }
}
