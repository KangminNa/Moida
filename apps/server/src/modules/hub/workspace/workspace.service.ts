import { Injectable } from '@nestjs/common';
import {
  type Actor,
  ChatTargets,
  Conflict,
  Database,
  EntityService,
  type Sql,
} from '../../platform';
import { Hub } from '../computer/hub';
import { HubQuery } from '../computer/hub.query';
import { HubLinks } from '../link/hub-links';
import { HubRelay } from '../link/hub-relay';
import { Workspace, type WorkspaceAsk } from './workspace';
import type { WorkspaceIdInput, WorkspaceStateInput } from './workspace.input';
import { WorkspaceQuery } from './workspace.query';
import { WorkspaceRepository } from './workspace.repository';
import type { WorkspaceView } from './workspace.view';

// 작업 공간 쓰기 (O2 2026-12-22, docs/허브.md 5n). 만들기는 대화가 청하고(이벤트 task.workspace.asked), 다시 만들기 · 지우기는 관리자(웹)만.
// 실제 git은 그 컴퓨터의 앱이 한다. 앱에 보내고 기다리는 일은 트랜잭션 밖이고, 꺼져 있던 컴퓨터는 다시 붙을 때 받는다 (resend)
@Injectable()
export class WorkspaceService extends EntityService<Workspace> {
  /** 지우기의 답을 기다리는 시간. 넘으면 지우는 중으로 두고 앱의 답이 오면 정해진다 */
  private static readonly REMOVE_MS = 60_000;

  constructor(
    db: Database,
    private readonly hubs: HubQuery,
    private readonly query: WorkspaceQuery,
    private readonly links: HubLinks,
    private readonly relay: HubRelay,
    private readonly targets: ChatTargets,
  ) {
    super(db);
  }

  protected store(tx: Sql): WorkspaceRepository {
    return new WorkspaceRepository(tx);
  }

  /** 대화가 청한 사본. 같은 id는 한 번만 (이벤트가 두 번 와도 하나) */
  async make(spaceId: string, ask: WorkspaceAsk): Promise<void> {
    const made = await this.transaction(async (tx) => {
      const store = this.store(tx);
      if (await store.known(spaceId, ask.id)) return null;
      const workspace = Workspace.open(spaceId, ask, new Date());
      await store.save(workspace);
      await this.callIn(tx, workspace);
      return workspace;
    });
    if (made) this.send(made);
  }

  /** 나눈 일이 끝났다 (이벤트 task.workspace.gather, O4a): 그 컴퓨터의 앱에 합치기를 시킨다. 꺼져 있으면 다시 붙을 때 */
  gather(spaceId: string, id: string, check: boolean): Promise<void> {
    return this.ask(spaceId, id, (w) => w.gather(check, new Date()));
  }

  /** 고르지 않은 후보의 사본을 치운다 (이벤트 task.workspace.close, O4b) */
  close(spaceId: string, id: string): Promise<void> {
    return this.ask(spaceId, id, (w) => w.close(new Date()));
  }

  private async ask(spaceId: string, id: string, act: (w: Workspace) => void): Promise<void> {
    const workspace = await this.transaction(async (tx) => {
      const store = this.store(tx);
      const found = await store.lock(spaceId, id);
      act(found);
      await store.save(found);
      if (found.waiting) await this.callIn(tx, found);
      return found;
    });
    if (workspace.waiting) this.send(workspace);
  }

  async retry(actor: Actor, req: WorkspaceIdInput): Promise<WorkspaceView> {
    actor.assertPerson();
    const before = await this.edit(actor, req.id, () => {});
    Workspace.assertGranted(await this.hubs.folders(actor, before.hubId), before.source);
    await this.tell(await this.edit(actor, req.id, (w) => w.retry(new Date())));
    return this.query.one(actor, req.id);
  }

  /** 지우기: 앱이 커밋하지 않은 파일이 없는지 보고 지운다. 거절하면 409 (workspace_dirty · workspace_leftover …)와 까닭 */
  async remove(actor: Actor, req: WorkspaceIdInput): Promise<WorkspaceView> {
    actor.assertPerson();
    const spaceId = actor.requireSpace();
    const before = await this.edit(actor, req.id, () => {});
    await this.hubs.gateOf(actor, before.hubId);
    if (!this.links.online(before.hubId))
      throw new Conflict('연결되지 않은 컴퓨터예요').because('offline');
    const busy = await this.targets.busy(spaceId, before.chatId);
    const going = await this.edit(actor, req.id, (w) => w.remove(busy, new Date()));
    const { type, data } = going.message(req.confirm);
    const answer = await this.links.ask<WorkspaceStateInput>(
      going.hubId,
      type,
      data,
      WorkspaceService.REMOVE_MS,
    );
    if (answer?.refused) throw WorkspaceService.refusal(answer.refused);
    return this.query.one(actor, req.id);
  }

  /** 앱의 workspace.state (연결이 hello를 마친 허브). 자기 컴퓨터의 사본만 */
  async settled(actor: Actor, hubId: string, input: WorkspaceStateInput): Promise<void> {
    Hub.deviceOf(actor);
    const settled = await this.transaction(async (tx) => {
      const store = this.store(tx);
      const workspace = await store.lock(actor.requireSpace(), input.workspaceId);
      if (workspace.hubId !== hubId) throw new Conflict('다른 컴퓨터의 사본이에요');
      if (workspace.settle(input.report, new Date())) await store.save(workspace);
      return workspace;
    });
    if (input.re !== null) this.links.answer(hubId, input.re, input);
    // 만드는 사이에 치우기로 했으면 이어서 치운다 (O4b)
    if (settled.waiting && input.report.merge === null && input.report.state === 'ready')
      await this.tell(settled);
  }

  /** 앱이 다시 붙었을 때: 답을 받지 못한 만들기 · 지우기 · 합치기를 다시 보낸다 (앱은 id마다 한 번만 한다) */
  async resend(actor: Actor, hubId: string): Promise<void> {
    Hub.deviceOf(actor);
    const waiting = await this.transaction((tx) => this.store(tx).waiting(hubId));
    for (const workspace of waiting) this.send(workspace);
  }

  /** 앱에 보낸다. 연결이 이 프로세스에 없으면(이벤트는 에이전트가 받는다) 쥔 쪽에 알린다 */
  private async tell(workspace: Workspace): Promise<void> {
    if (!this.send(workspace)) await this.relay.call(workspace.spaceId, workspace.hubId);
  }

  /** 연결이 이 프로세스에 없으면 커밋될 때 알린다: 커밋과 알림 사이에 에이전트가 꺼져도 빠지지 않게 */
  private async callIn(tx: Sql, { spaceId, hubId }: Workspace): Promise<void> {
    if (!this.links.online(hubId)) await this.relay.call(spaceId, hubId, tx);
  }

  private send(workspace: Workspace): boolean {
    const { type, data } = workspace.message();
    return this.links.send(workspace.hubId, type, data);
  }

  private edit(actor: Actor, id: string, act: (w: Workspace) => void): Promise<Workspace> {
    return this.transaction(async (tx) => {
      const store = this.store(tx);
      const workspace = await store.lock(actor.requireSpace(), id);
      act(workspace);
      await store.save(workspace);
      return workspace;
    });
  }

  private static refusal(no: NonNullable<WorkspaceStateInput['refused']>): Conflict {
    const rest = no.count - no.files.length;
    const names = `${no.files.join(', ')}${rest > 0 ? ` 외 ${rest}개` : ''}`;
    const [reason, message] =
      no.code === 'leftover'
        ? ['workspace_leftover', `저장소가 무시하는 파일도 함께 지워져요: ${names}`]
        : no.code === 'copied_changed'
          ? ['workspace_dirty', `원본에서 가져온 파일이 바뀌었어요: ${names}`]
          : no.code === 'detached'
            ? [
                'workspace_dirty',
                '어느 브랜치에도 없는 커밋이 있어요. 브랜치를 만든 뒤 지워 주세요',
              ]
            : no.code === 'in_use'
              ? ['workspace_busy', '다른 프로그램이 이 폴더를 쓰는 중이에요. 닫은 뒤 지워 주세요']
              : ['workspace_dirty', `커밋하지 않은 파일이 ${no.count}개 있어요: ${names}`];
    return new Conflict(message ?? '').because(reason ?? 'workspace_dirty');
  }
}
