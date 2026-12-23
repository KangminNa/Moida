import { Injectable } from '@nestjs/common';
import { Actor, Conflict, Database, EntityService, Forbidden, type Sql } from '../../platform';
import { HubLinks } from '../link/hub-links';
import { Hub } from './hub';
import type {
  HelloInput,
  HubHaltInput,
  HubPauseInput,
  HubProcStopInput,
  HubRenameInput,
  HubStateInput,
} from './hub.input';
import { HubQuery } from './hub.query';
import { HubRepository } from './hub.repository';
import type { HubListView, HubView } from './hub.view';

// 허브 쓰기 (H1 2026-12-17). hello · state는 허브 앱(프로필 hub의 기기)만, 이름은 그 컴퓨터의 주인(관리자나 팀원, O5a)만,
// 멈추기는 주인(웹)이나 그 허브 앱(그 컴퓨터의 사람). 멈춤 · 권한이 바뀌면 연결된 허브에 바로 알린다 (pushState)
@Injectable()
export class HubService extends EntityService<Hub> {
  constructor(
    db: Database,
    private readonly hubs: HubQuery,
    private readonly links: HubLinks,
  ) {
    super(db);
  }

  protected store(tx: Sql): HubRepository {
    return new HubRepository(tx);
  }

  /** 허브가 연결될 때: 처음이면 만들고, 아니면 허브가 아는 칸을 새로 적는다. 허브 id를 돌려준다 */
  async hello(actor: Actor, req: HelloInput): Promise<string> {
    const deviceId = Hub.deviceOf(actor);
    const spaceId = actor.requireSpace();
    return this.transaction(async (tx) => {
      const hubs = this.store(tx);
      const now = new Date();
      const found = await hubs.lockByDevice(spaceId, deviceId);
      const hub = found ?? Hub.open(spaceId, deviceId, actor.ownerId, req.columns, now);
      if (found) found.greet(req.columns, now);
      await hubs.save(hub);
      return hub.id;
    });
  }

  /** L2 준비가 바뀌었다 (허브의 state) */
  async state(actor: Actor, hubId: string, req: HubStateInput): Promise<void> {
    await this.ownHub(actor, hubId, (hub) => {
      hub.noteL2(req.ready, req.model);
      if (req.procs !== null) hub.noteProcs(req.procs.map((p) => ({ ...p })));
    });
  }

  /** 연결이 끊겼다: 마지막으로 본 때만 */
  async left(actor: Actor, hubId: string): Promise<void> {
    await this.ownHub(actor, hubId, (hub) => hub.seen(new Date()));
  }

  /** 멈추기 · 풀기. 관리자(웹)나 그 허브 앱. 허브에 바로 알린다 */
  async pause(actor: Actor, req: HubPauseInput): Promise<HubView> {
    if (actor.kind === 'device')
      await this.ownHub(actor, req.hubId, (h) => h.pause(req.paused, new Date()));
    else await this.edit(actor, req.hubId, (h) => h.pause(req.paused, new Date()));
    return this.pushState(actor, req.hubId);
  }

  /** 멈춤 단축키 (허브 앱만, H4h): 이 컴퓨터를 향한 대화를 멈추게 알린다 (hub.computer.halted) */
  async halt(actor: Actor, req: HubHaltInput): Promise<void> {
    await this.ownHub(actor, req.hubId, (h) => h.halt(req.reason, new Date()));
  }

  /** 모두 멈추기 (웹, 자기 컴퓨터만). 멈추지 않은 허브를 한 번에 멈추고 연결된 허브에 알린다. 다시 켜기는 하나씩 */
  async pauseAll(actor: Actor): Promise<HubListView> {
    actor.assertPerson();
    const ids = await this.transaction(async (tx) => {
      const hubs = this.store(tx);
      const running = await hubs.lockRunning(actor.requireSpace(), actor.ownerId);
      const now = new Date();
      for (const hub of running) {
        hub.pause(true, now);
        await hubs.save(hub);
      }
      return running.map((h) => h.id);
    });
    for (const id of ids) await this.pushState(actor, id);
    return this.hubs.list(actor);
  }

  async rename(actor: Actor, req: HubRenameInput): Promise<HubView> {
    await this.edit(actor, req.hubId, (h) => h.rename(req.name, new Date()));
    return this.hubs.one(actor, req.hubId);
  }

  /**
   * 오래 도는 명령 멈추기 (웹, 관리자만, H3b). 허브에 proc.stop을 보내고, 허브가 끝낸 뒤 state로 목록을 고친다.
   * 그 컴퓨터가 연결돼 있지 않으면 409 offline (앱을 끄면 명령도 함께 끝난다)
   */
  async stopProc(actor: Actor, req: HubProcStopInput): Promise<HubView> {
    await this.hubs.gateOf(actor, req.hubId);
    const view = await this.hubs.one(actor, req.hubId);
    if (!this.links.send(req.hubId, 'proc.stop', { procId: req.procId }))
      throw new Conflict('연결되지 않은 컴퓨터예요').because('offline');
    return view;
  }

  /** 허브의 지금 상태(멈춤 · 권한)를 연결된 허브에 보낸다. 웹의 답도 같은 View */
  async pushState(actor: Actor, hubId: string): Promise<HubView> {
    const view = await this.hubs.one(actor, hubId);
    this.links.sendState(hubId, view);
    return view;
  }

  /** 그 컴퓨터의 주인이 웹에서 고친다 (멈추기 · 이름: 몇 번 눌러도 같은 결과라 version을 묻지 않는다) */
  private async edit(actor: Actor, hubId: string, act: (hub: Hub) => void): Promise<void> {
    actor.assertPerson();
    await this.transaction(async (tx) => {
      const hubs = this.store(tx);
      const hub = await hubs.lock(actor.requireSpace(), hubId);
      actor.assertOwns(hub.ownerId);
      act(hub);
      await hubs.save(hub);
    });
  }

  private async ownHub(actor: Actor, hubId: string, act: (hub: Hub) => void): Promise<void> {
    const deviceId = Hub.deviceOf(actor);
    await this.transaction(async (tx) => {
      const hubs = this.store(tx);
      const hub = await hubs.lock(actor.requireSpace(), hubId);
      if (!hub.isDevice(deviceId)) throw new Forbidden(Actor.HUB, '이 허브의 앱이 아니에요');
      act(hub);
      await hubs.save(hub);
    });
  }
}
