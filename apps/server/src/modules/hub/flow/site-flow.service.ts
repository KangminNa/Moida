import { Injectable } from '@nestjs/common';
import {
  type Actor,
  Arrivals,
  type ArrivalTurn,
  ChatTargets,
  Conflict,
  Database,
  EntityService,
  RuleViolation,
  type Sql,
} from '../../platform';
import { Hub } from '../computer/hub';
import { HubRepository } from '../computer/hub.repository';
import { HubNotices } from '../hub-notices';
import { HubLinks } from '../link/hub-links';
import { HubRelay } from '../link/hub-relay';
import { SiteFlow } from './site-flow';
import type { FlowNewInput, FlowStateInput } from './site-flow.input';
import { SiteFlowRepository } from './site-flow.repository';

// 새것이 오면 도는 자동화 (2026-12-27, docs/허브.md 8p장). 확인은 앱이 AI 없이 하고, 새것이 있으면 수만 알린다.
// 여기서 그 대화에 회차 하나를 넣는다 (platform Arrivals → task). 읽은 글은 서버에 오지 않는다
@Injectable()
export class SiteFlowService extends EntityService<SiteFlow> {
  constructor(
    db: Database,
    private readonly targets: ChatTargets,
    private readonly arrivals: Arrivals,
    private readonly links: HubLinks,
    private readonly relay: HubRelay,
  ) {
    super(db);
  }

  protected store(tx: Sql): SiteFlowRepository {
    return new SiteFlowRepository(tx);
  }

  /** 앱의 flow.state. 답은 늘 서버가 아는 켬 · 끔 · 없음 */
  async report(actor: Actor, hubId: string, input: FlowStateInput): Promise<void> {
    Hub.deviceOf(actor);
    const spaceId = actor.requireSpace();
    const chatId = input.why === 'saved' ? await this.chatOf(spaceId, hubId, input.taskId) : null;
    const standing = await this.transaction(async (tx) => {
      const store = this.store(tx);
      const now = new Date();
      const old = await store.lockOrNull(spaceId, input.flowId);
      if (old && old.hubId !== hubId) throw new Conflict('다른 컴퓨터의 자동화예요');
      if (chatId === null && (!old || old.standing === 'gone')) return 'gone';
      const flow = old ?? SiteFlow.open(spaceId, hubId, input.flowId, chatId ?? '', now);
      const before = flow.stuck;
      if (chatId !== null) await this.start(tx, flow, chatId, input, now);
      else if (input.why === 'switched') await this.press(tx, flow, input, now);
      if (input.state !== 'gone') flow.report(input.state, input.reason, now);
      await store.save(flow);
      if (flow.stuck !== before) {
        const hub = await new HubRepository(tx).load(spaceId, hubId);
        await HubNotices.stuck(tx, hub, flow);
      }
      return flow.standing;
    });
    this.links.send(hubId, 'flow.set', { flowId: input.flowId, state: standing });
  }

  /** 앱의 flow.new. 같은 묶음은 회차 하나이고, 대화가 일하는 중이면 busy로 답해 앱이 다시 묻는다 */
  async arrived(actor: Actor, hubId: string, input: FlowNewInput): Promise<void> {
    Hub.deviceOf(actor);
    const spaceId = actor.requireSpace();
    const { flowId, batch, count, missed } = input;
    const [turn, standing] = await this.transaction(async (tx) => {
      const store = this.store(tx);
      const flow = await store.lockOrNull(spaceId, flowId);
      if (flow?.hubId !== hubId || flow.standing === 'gone') return [SiteFlowService.GONE, 'gone'];
      if (flow.standing === 'off') return [null, 'off'];
      const { name, site } = flow;
      const news = { flowId, hubId, batch, name, site, count, missed };
      const turn = await this.arrivals.news(tx, spaceId, news);
      if (turn.state === 'gone') await this.end(tx, flow, new Date());
      return [turn, turn.state === 'gone' ? 'gone' : null];
    });
    if (turn) this.links.send(hubId, 'flow.turn', { flowId, batch, ...turn });
    if (standing) this.links.send(hubId, 'flow.set', { flowId, state: standing });
  }

  /** 앱이 다시 붙었다: 앱이 들고 있지 않은 것은 스케줄까지 지운다 (로그아웃 · 앱을 지움) */
  async greet(actor: Actor, hubId: string, ids: readonly string[]): Promise<void> {
    Hub.deviceOf(actor);
    await this.transaction(async (tx) => {
      for (const flow of await this.store(tx).lockLive(hubId))
        if (!ids.includes(flow.id)) await this.end(tx, flow, new Date());
    });
  }

  /** 웹에서 켜고 끄거나 지웠다 (FlowSwitchedHandler, 에이전트 프로세스): 지금 모습을 다시 보고 앱에 알린다 */
  async follow(spaceId: string, flowId: string): Promise<void> {
    await this.transaction(async (tx) => {
      const store = this.store(tx);
      const flow = await store.lockOrNull(spaceId, flowId);
      if (!flow || flow.standing === 'gone') return;
      const standing = await this.arrivals.standing(tx, spaceId, flowId);
      if (flow.standing === standing) return;
      flow.switched(standing, new Date());
      await store.save(flow);
      await this.relay.call(spaceId, flow.hubId, tx);
    });
  }

  /** 웹에서 바뀐 것을 앱에 보낸다. 못 받았으면 앱이 다시 붙어 flow.state를 보낼 때 답으로 안다 */
  async resend(actor: Actor, hubId: string): Promise<void> {
    Hub.deviceOf(actor);
    const told = await this.transaction(async (tx) => {
      const store = this.store(tx);
      const flows = await store.lockUntold(hubId);
      for (const flow of flows) {
        flow.delivered();
        await store.save(flow);
      }
      return flows;
    });
    for (const { id, standing } of told)
      this.links.send(hubId, 'flow.set', { flowId: id, state: standing });
  }

  private static readonly GONE: ArrivalTurn = { state: 'gone', taskId: null };

  /** 이 앱의 러너가 쥔, 사람이 시킨 대화의 일이어야 켠다 */
  private async chatOf(spaceId: string, hubId: string, taskId: string): Promise<string> {
    const host = await this.targets.hostOf(spaceId, taskId);
    if (!host?.open || host.runsOn !== hubId || host.chatId === null)
      throw new RuleViolation('이 앱의 러너가 쥔 일이 아니에요').because('not_my_task');
    if (host.arrived)
      throw new RuleViolation('저절로 시작한 일은 자동화를 켜지 못해요').because('read_only');
    return host.chatId;
  }

  private async start(
    tx: Sql,
    flow: SiteFlow,
    chatId: string,
    input: FlowStateInput,
    now: Date,
  ): Promise<void> {
    const { spaceId, hubId, id: flowId } = flow;
    if (flow.isNew || flow.standing === 'gone')
      if ((await this.store(tx).lockLive(hubId)).length >= SiteFlow.MAX)
        throw new RuleViolation(`자동화는 컴퓨터마다 ${SiteFlow.MAX}개까지예요`).because(
          'too_many',
        );
    flow.start(input.given, chatId, now);
    const { name, everyMinutes } = input.given;
    const { instruction } = input;
    await this.arrivals.open(tx, spaceId, { flowId, chatId, name, everyMinutes, instruction });
  }

  /** 앱에서 켜고 끄거나 지웠다 */
  private async press(tx: Sql, flow: SiteFlow, input: FlowStateInput, now: Date): Promise<void> {
    if (input.state === 'gone') await this.arrivals.close(tx, flow.spaceId, flow.id);
    const standing =
      input.state === 'gone'
        ? 'gone'
        : await this.arrivals.turn(tx, flow.spaceId, flow.id, input.on);
    flow.stand(standing, now);
  }

  private async end(tx: Sql, flow: SiteFlow, now: Date): Promise<void> {
    await this.arrivals.close(tx, flow.spaceId, flow.id);
    flow.stand('gone', now);
    await this.store(tx).save(flow);
    const hub = await new HubRepository(tx).load(flow.spaceId, flow.hubId);
    await HubNotices.stuck(tx, hub, flow);
  }
}
