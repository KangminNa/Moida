import { Injectable } from '@nestjs/common';
import type { Actor } from '../base/actor';
import { BaseService } from '../base/base-service';
import { Database } from '../base/database';
import { DomainEvent } from '../base/event';
import { Outbox } from '../base/outbox';
import { NoticePolicy } from './notice.policy';
import { NoticeCatalog } from './notice-catalog';
import { NoticeSettingsRepository } from './notice-settings.repository';
import { PushGateway } from './push.gateway';
import { PushRepository } from './push.repository';
import { PushSubscription } from './push-subscription';

// 알림을 브라우저 푸시로 보낸다 (7단계). 에이전트의 마감 작업이 알림이 남거나 바뀌면(Notices.post가 깨움),
// 그리고 남은 알림을 다시 볼 때(조용한 시간이 끝날 때 · 묶음 시각, NoticePolicy.nextAt) 부른다. 공간마다:
//   짧은 트랜잭션: 아직 다루지 않은 알림을 잠그고(SKIP LOCKED) NoticePolicy로 정한 뒤, 다룬 것으로 적는다
//   트랜잭션 밖: 구독마다 보낸다 (먼저 적으므로 많아야 한 번 간다. 닿지 못한 푸시는 다시 보내지 않는다)
//   짧은 트랜잭션: 구독마다 결과를 적는다 (사라진 구독 · 실패가 쌓인 구독은 지운다)
// 구독이 없는 공간도 다룬 것으로 적는다: 나중에 구독해도 지난 알림이 한꺼번에 울리지 않게.
// 보내기로 정한 것 가운데 종류의 메일이 켜진 것마다 platform.notice.sent도 같은 트랜잭션에 남긴다 (2026-11-26, 종류별 메일 2026-11-27):
// 푸시와 같은 때 · 같은 묶음으로 플러그인이 다른 길(이메일 플러그인 email)로도 보낸다. 브라우저 구독이 없어도 남긴다.
@Injectable()
export class NoticePushService extends BaseService {
  /** 한 차례에 공간 하나에서 다루는 알림 수 */
  private static readonly BATCH = 200;
  /** 바깥으로 알리기로 정한 알림 하나 (플러그인이 듣는다) */
  static readonly SENT = 'platform.notice.sent';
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

  /** 공간 하나. 남은 알림을 다시 볼 때 (한 차례에 다 못 다뤘으면 지금) */
  private async runSpace(spaceId: string): Promise<Date | null> {
    const now = new Date();
    const kinds = this.catalog.all();
    const { plan, targets, next } = await this.transaction(async (tx) => {
      const store = new PushRepository(tx);
      const pending = await store.lockPending(spaceId, NoticePushService.BATCH);
      const settings = await new NoticeSettingsRepository(tx).load(spaceId);
      const decided = this.policy.decide(pending, settings, kinds, now);
      await store.markHandled(decided.handled, now);
      await new Outbox(tx).publish(
        decided.mails.map(
          (m) =>
            new DomainEvent(NoticePushService.SENT, 1, spaceId, {
              title: m.title,
              body: m.body,
              link: m.link,
              tag: m.tag,
            }),
        ),
      );
      const left = pending.length - decided.handled.length;
      const full = pending.length === NoticePushService.BATCH;
      const at = full ? now : this.policy.nextAt(left, settings, now);
      return { plan: decided, targets: await store.targets(spaceId), next: at };
    });
    if (plan.messages.length === 0 || targets.length === 0) return next;
    const results: [string, number][] = [];
    for (const target of targets)
      for (const message of plan.messages)
        results.push([target.id, await this.gateway.send(target, message, now)]);
    await this.transaction(async (tx) => {
      const store = new PushRepository(tx);
      for (const [id, status] of results)
        await store.record(id, status, now, PushSubscription.FAILS_MAX);
    });
    return next;
  }
}
