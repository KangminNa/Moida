import { Injectable } from '@nestjs/common';
import {
  Actor,
  AgentActor,
  Database,
  EntityService,
  Forbidden,
  Idempotency,
  SettingActor,
  type SettingChangeInput,
  SettingOutcome,
  type Sql,
} from '../../platform';
import { Approval } from '../approval/approval';
import { ApprovalRepository } from '../approval/approval.repository';
import { DraftOutputQuery } from '../output/draft-output.query';
import { ProjectQuery } from '../project/project.query';
import { SettingChanges } from '../setting-change/setting-change.policy';
import { WorkItem } from './work-item';
import type {
  AdvanceWorkItemInput,
  CreateWorkItemInput,
  PickDesignInput,
  UpdateWorkItemInput,
  WorkItemRequestedInput,
} from './work-item.input';
import { WorkItemQuery } from './work-item.query';
import { WorkItemRepository } from './work-item.repository';
import { WorkItemAdvancedView } from './work-item.view';
import { WorkItemShip } from './work-item-ship';
import { WorkItemSpecRepository } from './work-item-spec.repository';

// 일감 쓰기 (docs/운영.md 13.3 · 13.5 P3). 관리자는 만들고 고친다(상태 · 단계 포함, 지우지 않는다).
// 에이전트(Moda)는 그 작업의 프로젝트 일감만 단계를 넘기고(work_item_advance), 배포 단계는 관리자 승인 뒤에 서버가 넘긴다 (원칙 7)
@Injectable()
export class WorkItemService extends EntityService<WorkItem> {
  private static readonly CREATE = 'create_work_item';
  private static readonly ADVANCE = 'work_item_advance';
  private static readonly SHIP = 'work_item_ship';
  private static readonly ROOM = 'work_item_room';

  constructor(
    db: Database,
    private readonly query: WorkItemQuery,
    private readonly projects: ProjectQuery,
    private readonly drafts: DraftOutputQuery,
  ) {
    super(db);
  }

  protected store(tx: Sql): WorkItemRepository {
    return new WorkItemRepository(tx);
  }

  /** 만들기 (관리자): 보관하지 않은 프로젝트에만. 같은 requestId가 다시 오면 처음 만든 것 */
  async create(actor: Actor, req: CreateWorkItemInput): Promise<WorkItem> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    await this.projects.assertLive(actor, req.projectId);
    if (req.chatId !== null) await this.query.assertChat(actor, req.chatId);
    return this.transaction(async (tx) => {
      const items = this.store(tx);
      const once = new Idempotency(tx, actor.id ?? spaceId, req.requestId, WorkItemService.CREATE);
      const before = await once.previous();
      if (before) return items.load(spaceId, String(before.id));
      const item = WorkItem.open(spaceId, req.projectId, req.chatId, req.fields, new Date());
      await items.save(item);
      await once.remember({ id: item.id });
      return item;
    });
  }

  /**
   * 코드 작업의 일감 (C, 이벤트 task.work_item.requested → WorkItemRequestedHandler, 시스템).
   * 작업마다 하나: 같은 requestId · 이미 그 작업의 일감이 있으면 아무것도 하지 않는다 (두 번 불려도 같다).
   * 프로젝트를 보관했으면 만들지 않는다
   */
  async openForRoom(actor: Actor, spaceId: string, req: WorkItemRequestedInput): Promise<void> {
    actor.assertOwnerOrSystem();
    await this.transaction(async (tx) => {
      const once = new Idempotency(tx, spaceId, req.requestId, WorkItemService.ROOM);
      if (await once.previous()) return;
      const items = this.store(tx);
      const project = await this.projects.rowOf(tx, spaceId, req.projectId);
      if (project.archived_at === null && !(await items.hasRoom(spaceId, req.roomId))) {
        const fields = { title: req.title, description: req.description };
        await items.save(WorkItem.forRoom(spaceId, req.projectId, req.roomId, fields, new Date()));
      }
      await once.remember({ roomId: req.roomId });
    });
  }

  /** 고치기 (관리자): 본 version이 지금과 다르면 409 */
  update(actor: Actor, req: UpdateWorkItemInput): Promise<WorkItem> {
    return this.changeAsOwner(actor, req, (item) => item.edit(req.changes, req.move, new Date()));
  }

  /**
   * 시안 고르기 (관리자, docs/운영.md 13.4 · P4): 고른 결과물이 이 공간의 시안(HTML)인지 본 뒤 일감에 적고,
   * 디자인 단계였으면 다음 단계로 (WorkItem.pickDesign). 본 version이 지금과 다르면 409
   */
  async pickDesign(actor: Actor, req: PickDesignInput): Promise<WorkItem> {
    actor.assertOwner();
    await this.drafts.drafts(actor, actor.requireSpace(), [req.outputId]);
    return this.changeAsOwner(actor, req, (item) => item.pickDesign(req.outputId, new Date()));
  }

  /**
   * 에이전트의 단계 넘기기 (MCP work_item_advance, 작업 토큰): 그 작업의 프로젝트 일감에만. 같은 request_id는 한 번.
   * 배포(ship)로 가려면 넘기지 않고 설정 바꾸기 승인(설정 work_item op ship)을 올린다: 일감 · 작업마다 하나
   */
  async advance(actor: Actor, req: AdvanceWorkItemInput): Promise<WorkItemAdvancedView> {
    if (!(actor instanceof AgentActor) || !actor.spaceId) throw new Forbidden(Actor.AGENT);
    const { spaceId, agentId, taskId } = actor;
    const projectId = await this.projects.idOfTask(actor, taskId);
    const now = new Date();
    return this.transaction(async (tx) => {
      const items = this.store(tx);
      const item = await items.lock(spaceId, req.id);
      if (projectId !== item.projectId)
        throw new Forbidden(Actor.AGENT, '이 작업의 프로젝트 일감이 아니에요');
      const once = new Idempotency(tx, taskId, req.requestId, WorkItemService.ADVANCE);
      const before = await once.previous();
      if (before) {
        const row = await this.query.rowOf(tx, spaceId, item.id);
        return new WorkItemAdvancedView(row, (before.approvalId as string | null) ?? null);
      }
      const spec = await new WorkItemSpecRepository(tx).latest(item.id);
      const moved = item.advance(req.step, now, spec?.revision ?? 0);
      await items.save(item);
      const approvalId =
        moved === 'needs_approval'
          ? await this.askShip(tx, spaceId, item, { agentId, taskId }, req.note, now)
          : null;
      await once.remember({ approvalId });
      return new WorkItemAdvancedView(await this.query.rowOf(tx, spaceId, item.id), approvalId);
    });
  }

  /** 설정 바꾸기 제안의 미리 해 보기: 같은 줄을 지나고 저장하지 않는다 */
  async rehearseSetting(actor: Actor, change: SettingChangeInput): Promise<void> {
    const spaceId = SettingActor.spaceOf(actor);
    await this.transaction(async (tx) => {
      const item = await this.store(tx).lock(spaceId, String(change.targetId));
      item.assertVersion(change.version);
      item.ship(new Date());
    });
  }

  /** 승인한 배포 단계: 승인마다 한 번. 그사이 일감이 바뀌었으면 실패로 끝난다 (다시 올린다) */
  async applySetting(actor: Actor, change: SettingChangeInput): Promise<void> {
    const spaceId = SettingOutcome.spaceOf(actor, change.key);
    await SettingOutcome.settle(
      (work) => this.transaction(work),
      SettingChanges.TOPIC,
      spaceId,
      change.key,
      async (tx) => {
        const items = this.store(tx);
        const item = await items.lock(spaceId, String(change.targetId));
        item.assertVersion(change.version);
        item.ship(new Date());
        await items.save(item);
      },
    );
  }

  /** 배포 승인을 올린다 (작업은 기다리지 않는다: 승인되면 서버가 단계를 넘긴다) */
  private async askShip(
    tx: Sql,
    spaceId: string,
    item: WorkItem,
    by: { agentId: string; taskId: string },
    note: string | null,
    now: Date,
  ): Promise<string> {
    const once = new Idempotency(tx, by.taskId, item.id, WorkItemService.SHIP);
    const before = await once.previous();
    if (before) return String(before.approvalId);
    const row = await this.query.rowOf(tx, spaceId, item.id);
    const approval = Approval.open(
      {
        space_id: spaceId,
        task_id: null,
        agent_id: by.agentId,
        action: Approval.SETTING_CHANGE,
        target_kind: WorkItemShip.SETTING.setting,
        target_id: item.id,
        target_version: item.version,
        note: note ?? `일감 "${row.title.slice(0, 80)}"을 배포 단계로 넘겨요`,
        payload: WorkItemShip.proposal(item, row).payload(),
      },
      now,
    );
    await new ApprovalRepository(tx).save(approval);
    await once.remember({ approvalId: approval.id });
    return approval.id;
  }
}
