import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseQuery,
  Database,
  MemberActor,
  MemberDirectory,
  NotFound,
} from '../../platform';
import { QuotaLeftView, ReaderMeView } from '../query/search.view';
import { quota } from '../search.schema';
import { Quota } from './quota';
import { type QuotaNumbers, QuotaRules } from './quota.policy';
import type { QuotaView } from './quota.view';
import { UseRepository } from './use.repository';

// 횟수 읽기 (docs/검색.md 13b): 관리자는 설정, 회원은 남은 횟수 · 내 정보
@Injectable()
export class QuotaQuery extends BaseQuery {
  constructor(
    db: Database,
    private readonly directory: MemberDirectory,
  ) {
    super(db);
  }

  /** 설정 (관리자만). 줄이 없으면 기본값 · version 0 */
  async settings(actor: Actor): Promise<QuotaView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const row = await this.row(quota, { space_id: spaceId });
    return (row ? Quota.restore(row) : Quota.fresh(spaceId, new Date())).view();
  }

  /** 가입한 사람의 남은 횟수 */
  async left(actor: Actor): Promise<QuotaLeftView> {
    const me = MemberActor.require(actor);
    const now = new Date();
    const n = await this.numbers(me.memberSpaceId);
    const left = QuotaRules.left(n, await new UseRepository(this.sql).counts(me.id, now));
    return new QuotaLeftView(left.freeLeft, left.weekLeft, QuotaRules.resetsAt(now));
  }

  /** 검색의 내 정보 (GET api/search/me): 주소 · 가입한 때는 회원 주소록(account), 남은 횟수는 여기 */
  async me(actor: Actor): Promise<ReaderMeView> {
    const me = MemberActor.require(actor);
    const profile = (await this.directory.profiles(this.sql, [me.id])).get(me.id);
    if (!profile) throw new NotFound('가입 정보를 찾을 수 없어요');
    return new ReaderMeView(
      { email: profile.email, created_at: profile.joinedAt },
      await this.left(actor),
    );
  }

  /** 공간의 숫자 (줄이 없으면 기본값). 검색 흐름이 같은 값을 쓴다 */
  async numbers(spaceId: string): Promise<QuotaNumbers> {
    const row = await this.row(quota, { space_id: spaceId });
    return row ? Quota.restore(row).numbers : QuotaRules.DEFAULTS;
  }
}
