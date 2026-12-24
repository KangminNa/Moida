import { Injectable } from '@nestjs/common';
import {
  type Actor,
  ChatFollows,
  ChatTargets,
  Conflict,
  Database,
  EntityService,
  type FollowTurn,
  RuleViolation,
  type Sql,
} from '../../platform';
import { Hub } from '../computer/hub';
import { HubRepository } from '../computer/hub.repository';
import { HubNotices } from '../hub-notices';
import { HubLinks } from '../link/hub-links';
import { ReplyWatch } from './reply-watch';
import type { WatchStateInput } from './reply-watch.input';
import { ReplyWatchQuery } from './reply-watch.query';
import { ReplyWatchRepository } from './reply-watch.repository';
import type { ReplyWatchView } from './reply-watch.view';

// 답장 오면 이어서 답하기 (V5b 2026-12-24, docs/허브.md 5z-3장). 앱이 알린 모습을 적고, 상대의 새 말이 오면
// 그 세션에 회차 하나를 넣어 Moda를 깨운다 (platform ChatFollows). 읽은 말은 오지 않는다: Moda가 그 앱에서 읽는다
@Injectable()
export class ReplyWatchService extends EntityService<ReplyWatch> {
  constructor(
    db: Database,
    private readonly targets: ChatTargets,
    private readonly follows: ChatFollows,
    private readonly links: HubLinks,
    private readonly watches: ReplyWatchQuery,
  ) {
    super(db);
  }

  protected store(tx: Sql): ReplyWatchRepository {
    return new ReplyWatchRepository(tx);
  }

  /** 앱의 watch.state. 처음이면 그 앱의 러너가 쥔 열린 일이 연 것이어야 한다. heard면 회차를 넣고 그 지금 모습을 답한다 */
  async report(actor: Actor, hubId: string, input: WatchStateInput): Promise<void> {
    Hub.deviceOf(actor);
    const spaceId = actor.requireSpace();
    const host = await this.targets.hostOf(spaceId, input.taskId);
    const [watch, turn] = await this.transaction(async (tx) => {
      const store = this.store(tx);
      const now = new Date();
      let watch = await store.lockOrNull(spaceId, input.watchId);
      if (watch && watch.hubId !== hubId) throw new Conflict('다른 컴퓨터의 지켜보기예요');
      if (!watch) {
        if (!host?.open || host.runsOn !== hubId || host.chatId === null)
          throw new RuleViolation('이 앱의 러너가 쥔 일이 아니에요').because('not_my_task');
        const { watchId: id, taskId, app, partner, max, until } = input;
        const start = { id, hubId, chatId: host.chatId, taskId, app, partner, max, until };
        watch = ReplyWatch.open(spaceId, start, now);
      }
      if (watch.stopped) return [watch, null];
      watch.report(input.report, now);
      const turn = watch.heard ? await this.wake(tx, watch) : null;
      if (turn?.taskId) watch.handTo(turn.taskId);
      if (turn?.state === 'gone') watch.stop(ReplyWatch.GONE, now);
      await store.save(watch);
      const hub = await new HubRepository(tx).load(spaceId, hubId);
      await HubNotices.answering(tx, hub, watch);
      return [watch, turn];
    });
    if (turn) this.links.send(hubId, 'watch.turn', { watchId: watch.id, n: watch.turn, ...turn });
    else if (watch.stopped && input.report.state !== 'stopped') this.off(hubId, watch.id);
  }

  /** 앱이 다시 붙었다: 앱이 들고 있지 않은 것은 끝난 것이고, 그사이 웹에서 멈춘 것은 앱도 멈춘다 */
  async greet(actor: Actor, hubId: string, ids: readonly string[]): Promise<void> {
    Hub.deviceOf(actor);
    const off = await this.transaction(async (tx) => {
      const store = this.store(tx);
      const hub = await new HubRepository(tx).load(actor.requireSpace(), hubId);
      for (const watch of await store.liveOf(hubId)) {
        if (ids.includes(watch.id)) continue;
        watch.stop(ReplyWatch.APP_CLOSED, new Date());
        await store.save(watch);
        await HubNotices.answering(tx, hub, watch);
      }
      return ids.length > 0 ? store.stoppedAmong(hubId, ids) : [];
    });
    for (const id of off) this.off(hubId, id);
  }

  /** 웹의 멈추기 (그 컴퓨터의 주인만). 꺼져 있으면 다시 붙을 때 앱이 멈춘다 */
  async stop(actor: Actor, id: string): Promise<ReplyWatchView> {
    actor.assertPerson();
    const hubId = await this.transaction(async (tx) => {
      const store = this.store(tx);
      const watch = await store.lock(actor.requireSpace(), id);
      const hub = await new HubRepository(tx).load(watch.spaceId, watch.hubId);
      actor.assertOwns(hub.ownerId);
      watch.stop(ReplyWatch.PERSON, new Date());
      await store.save(watch);
      await HubNotices.answering(tx, hub, watch);
      return watch.hubId;
    });
    this.off(hubId, id);
    return this.watches.one(actor, id);
  }

  private wake(tx: Sql, watch: ReplyWatch): Promise<FollowTurn> {
    const { spaceId, chatId, id, hubId, partner, app, turn } = watch;
    const ask = { hubId, watchId: id, partner, app };
    return this.follows.within(tx).heard(spaceId, chatId, `${id}:${turn}`, ask);
  }

  private off(hubId: string, watchId: string): void {
    this.links.send(hubId, 'watch.off', { watchId });
  }
}
