import { Injectable } from '@nestjs/common';
import type { Actor } from '../base/actor';
import { BaseService } from '../base/base-service';
import { Database, type Sql } from '../base/database';
import { DeskUsePolicy } from './desk-use.policy';
import { DeskUses } from './desk-uses';
import { NoticePolicy } from './notice.policy';
import { NoticeCatalog } from './notice-catalog';
import { NoticeSettingsRepository } from './notice-settings.repository';
import { PushGateway } from './push.gateway';
import { PushRepository } from './push.repository';
import { PushSubscription, type PushTarget } from './push-subscription';

// 알림을 브라우저 푸시로 보낸다 (7단계). 에이전트의 마감 작업이 알림이 남거나 바뀌면(Notices.post가 깨움),
// 그리고 남은 알림을 다시 볼 때(조용한 시간이 끝날 때 · 묶음 시각, NoticePolicy.nextAt) 부른다. 공간마다:
//   짧은 트랜잭션: 아직 다루지 않은 알림을 잠그고(SKIP LOCKED) NoticePolicy로 정한 뒤, 다룬 것으로 적는다
//   트랜잭션 밖: 구독마다 보낸다 (먼저 적으므로 많아야 한 번 간다. 닿지 못한 푸시는 다시 보내지 않는다)
//   짧은 트랜잭션: 구독마다 결과를 적는다 (사라진 구독 · 실패가 쌓인 구독은 지운다)
// 휴대폰은 사람이 컴퓨터를 쓰는 동안 미룬다: 그때는 desk_sent_at만 적고, 자리를 비우면(DeskUses가 깨움) 마저 보낸다.
// 구독이 없는 공간도 다룬 것으로 적는다: 나중에 구독해도 지난 알림이 한꺼번에 울리지 않게.
@Injectable()
export class NoticePushService extends BaseService {
  /** 한 차례에 공간 하나에서 다루는 알림 수 */
  private static readonly BATCH = 200;
  private readonly policy = new NoticePolicy();

  constructor(
    db: Database,
    private readonly catalog: NoticeCatalog,
    private readonly gateway: PushGateway,
  ) {
    super(db);
  }

  /** 보내고, 남은 알림을 다시 볼 가장 이른 때를 돌려준다 (없으면 null) */
  async run(actor: Actor): Promise<Date | null> {
    actor.assertOwnerOrSystem();
    let next: Date | null = null;
    for (const spaceId of await new PushRepository(this.db.sql).pendingSpaces()) {
      const at = await this.runSpace(spaceId);
      if (at !== null && (next === null || at < next)) next = at;
    }
    return next;
  }

  /** 서버가 다시 떴다: 꺼지기 전의 "컴퓨터 쓰는 중"이 남아 휴대폰을 계속 막지 않게 한다 */
  async restarted(actor: Actor, started: Date): Promise<void> {
    actor.assertOwnerOrSystem();
    await this.transaction((tx) => new DeskUses(tx).restarted(started));
  }

  /** 공간 하나. 남은 알림을 다시 볼 때 (한 차례에 다 못 다뤘으면 지금) */
  private async runSpace(spaceId: string): Promise<Date | null> {
    const now = new Date();
    const kinds = this.catalog.all();
    const { plan, targets, next } = await this.transaction(async (tx) => {
      const store = new PushRepository(tx);
      const pending = await store.lockPending(spaceId, NoticePushService.BATCH);
      const settings = await new NoticeSettingsRepository(tx).load(spaceId);
      const devices = await store.targets(spaceId);
      const phonesAt = await NoticePushService.phonesAt(tx, spaceId, devices, now);
      const decided = this.policy.decide(pending, settings, kinds, now, phonesAt);
      await store.markDesk(decided.desked, now);
      await store.markHandled(decided.handled, now);
      const more = pending.length === NoticePushService.BATCH && decided.moved;
      const at = more ? now : this.policy.nextAt(decided.waits, settings, now, phonesAt);
      return { plan: decided, targets: devices, next: at };
    });
    const results: [string, number][] = [];
    for (const target of targets)
      for (const message of target.phone ? plan.phone : plan.desk)
        results.push([target.id, await this.gateway.send(target, message, now)]);
    if (results.length > 0)
      await this.transaction(async (tx) => {
        const store = new PushRepository(tx);
        for (const [id, status] of results)
          await store.record(id, status, now, PushSubscription.FAILS_MAX);
      });
    return next;
  }

  /** 휴대폰에 보내도 되는 때. 미루는 것은 대신 받을 컴퓨터가 있을 때만이다 (모르는 기기는 컴퓨터로 치지 않는다) */
  private static async phonesAt(
    tx: Sql,
    spaceId: string,
    targets: readonly PushTarget[],
    now: Date,
  ): Promise<Date | null> {
    const split = targets.some((t) => t.phone === true) && targets.some((t) => t.phone === false);
    return split ? DeskUsePolicy.awayAt(await new DeskUses(tx).of(spaceId), now) : now;
  }
}
