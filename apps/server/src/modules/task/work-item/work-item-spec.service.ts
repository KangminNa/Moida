import { Injectable } from '@nestjs/common';
import {
  Actor,
  AgentActor,
  BaseService,
  Database,
  Forbidden,
  Idempotency,
  RuleViolation,
  SettingActor,
  type SettingChangeInput,
  SettingOutcome,
  type Sql,
  StaleVersion,
} from '../../platform';
import { Approval } from '../approval/approval';
import { ApprovalRepository } from '../approval/approval.repository';
import { ProjectQuery } from '../project/project.query';
import { SettingChanges } from '../setting-change/setting-change.policy';
import type { WorkItemSpecBy } from '../task.tables';
import type { WorkItem } from './work-item';
import { WorkItemQuery } from './work-item.query';
import { WorkItemRepository } from './work-item.repository';
import { WorkItemSpecSavedView, type WorkItemSpecView } from './work-item.view';
import { WorkItemSpec } from './work-item-spec';
import type { PostWorkItemSpecInput, WriteWorkItemSpecInput } from './work-item-spec.input';
import { WorkItemSpecQuery } from './work-item-spec.query';
import { WorkItemSpecRepository } from './work-item-spec.repository';
import { WorkItemSpecEdit } from './work-item-spec-edit';

/** 새 판을 쌓을 자리: 잠근 일감과 그 마지막 판 */
type SpecSlot = {
  item: WorkItem;
  items: WorkItemRepository;
  specs: WorkItemSpecRepository;
  latest: WorkItemSpec | null;
};

// 설계서 쓰기 (docs/운영.md D29 · 13.3 P8). 판을 추가만 한다. 판 번호는 일감을 잠근 뒤 정해 둘이 같은 번호를 쓰지 않는다.
// Moda(대표)의 work_item_spec: 그 작업의 프로젝트 일감만, 본 판(base_revision)이 마지막 판이어야 한다.
// 마지막 판이 관리자의 것이면 판 대신 설정 바꾸기 제안(work_item_spec)을 올린다 (원칙 3). 관리자는 콘솔에서 바로 쌓는다
@Injectable()
export class WorkItemSpecService extends BaseService {
  private static readonly WRITE = 'work_item_spec';
  private static readonly OWNER = 'work_item_spec_owner';

  constructor(
    db: Database,
    private readonly query: WorkItemSpecQuery,
    private readonly items: WorkItemQuery,
    private readonly projects: ProjectQuery,
  ) {
    super(db);
  }

  /** MCP work_item_spec (Moda의 작업 토큰). 같은 request_id는 처음 답 */
  async write(actor: Actor, req: WriteWorkItemSpecInput): Promise<WorkItemSpecSavedView> {
    if (!(actor instanceof AgentActor) || !actor.spaceId) throw new Forbidden(Actor.AGENT);
    await this.query.assertLead(actor);
    const { spaceId, agentId, taskId } = actor;
    const projectId = await this.projects.idOfTask(actor, taskId);
    const now = new Date();
    return this.transaction(async (tx) => {
      const once = new Idempotency(tx, taskId, req.requestId, WorkItemSpecService.WRITE);
      const before = await once.previous();
      if (before)
        return new WorkItemSpecSavedView(
          req.workItemId,
          (before.revision as number | null) ?? null,
          (before.approvalId as string | null) ?? null,
        );
      const slot = await this.slot(tx, spaceId, req.workItemId, req.baseRevision);
      if (projectId !== slot.item.projectId)
        throw new Forbidden(Actor.AGENT, '이 작업의 프로젝트 일감이 아니에요');
      if (slot.latest?.byOwner) {
        const approvalId = await this.askEdit(
          tx,
          spaceId,
          slot,
          req.body,
          { agentId, taskId },
          now,
        );
        await once.remember({ revision: null, approvalId });
        return new WorkItemSpecSavedView(req.workItemId, null, approvalId);
      }
      const spec = await this.append(slot, spaceId, req.body, { kind: 'agent', taskId }, now);
      await once.remember({ revision: spec.revision, approvalId: null });
      return new WorkItemSpecSavedView(req.workItemId, spec.revision, null);
    });
  }

  /** 관리자의 판 (콘솔). 같은 requestId는 처음 만든 판 */
  async post(actor: Actor, req: PostWorkItemSpecInput): Promise<WorkItemSpecView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    return this.transaction(async (tx) => {
      const once = new Idempotency(
        tx,
        actor.id ?? spaceId,
        req.requestId,
        WorkItemSpecService.OWNER,
      );
      const specs = new WorkItemSpecRepository(tx);
      const before = await once.previous();
      if (before) return (await specs.load(spaceId, String(before.id))).view();
      const slot = await this.slot(tx, spaceId, req.workItemId, req.baseRevision);
      const spec = await this.append(
        slot,
        spaceId,
        req.body,
        { kind: 'owner', taskId: null },
        new Date(),
      );
      await once.remember({ id: spec.id });
      return spec.view();
    });
  }

  /** 설정 바꾸기 제안의 미리 해 보기: 같은 줄을 지나고 저장하지 않는다 */
  async rehearseSetting(actor: Actor, change: SettingChangeInput): Promise<void> {
    const spaceId = SettingActor.spaceOf(actor);
    await this.transaction(async (tx) => {
      const slot = await this.slot(tx, spaceId, String(change.targetId), change.version);
      WorkItemSpec.write(
        spaceId,
        slot.item.id,
        change.version,
        WorkItemSpecEdit.bodyOf(change.body),
        { kind: 'agent', taskId: null },
        new Date(),
      );
    });
  }

  /** 승인한 제안: Moda의 판으로 쌓는다. 그사이 판이 늘었으면 실패로 끝난다 (다시 올린다) */
  async applySetting(actor: Actor, change: SettingChangeInput): Promise<void> {
    const spaceId = SettingOutcome.spaceOf(actor, change.key);
    await SettingOutcome.settle(
      (work) => this.transaction(work),
      SettingChanges.TOPIC,
      spaceId,
      change.key,
      async (tx) => {
        const slot = await this.slot(tx, spaceId, String(change.targetId), change.version);
        const text = WorkItemSpecEdit.bodyOf(change.body);
        await this.append(slot, spaceId, text, { kind: 'agent', taskId: null }, new Date());
      },
    );
  }

  /** 일감을 잠그고 마지막 판을 본다: 닫힌 일감 422, 본 판이 마지막이 아니면 409 */
  private async slot(tx: Sql, spaceId: string, id: string, seen: number): Promise<SpecSlot> {
    const items = new WorkItemRepository(tx);
    const item = await items.lock(spaceId, id);
    if (item.closed) throw new RuleViolation('끝났거나 그만둔 일감이에요');
    const specs = new WorkItemSpecRepository(tx);
    const latest = await specs.latest(item.id);
    const current = latest?.revision ?? 0;
    if (seen !== current)
      throw new StaleVersion(`설계서가 그사이 바뀌었어요: 마지막 판은 ${current}이에요`);
    return { item, items, specs, latest };
  }

  private async append(
    slot: SpecSlot,
    spaceId: string,
    body: string,
    by: { kind: WorkItemSpecBy; taskId: string | null },
    now: Date,
  ): Promise<WorkItemSpec> {
    const spec = WorkItemSpec.write(
      spaceId,
      slot.item.id,
      slot.latest?.revision ?? 0,
      body,
      by,
      now,
    );
    await slot.specs.save(spec);
    slot.item.specWritten(now);
    await slot.items.save(slot.item);
    return spec;
  }

  /** 관리자 판 위의 새 판을 승인으로 올린다 (일감 · 작업마다 하나, 작업은 기다리지 않는다) */
  private async askEdit(
    tx: Sql,
    spaceId: string,
    slot: SpecSlot,
    body: string,
    by: { agentId: string; taskId: string },
    now: Date,
  ): Promise<string> {
    const once = new Idempotency(tx, by.taskId, slot.item.id, WorkItemSpecService.WRITE);
    const before = await once.previous();
    if (before) return String(before.approvalId);
    const latest = slot.latest as WorkItemSpec;
    WorkItemSpec.write(
      spaceId,
      slot.item.id,
      latest.revision,
      body,
      { kind: 'agent', taskId: null },
      now,
    );
    const row = await this.items.rowOf(tx, spaceId, slot.item.id);
    const approval = Approval.open(
      {
        space_id: spaceId,
        task_id: null,
        agent_id: by.agentId,
        action: Approval.SETTING_CHANGE,
        target_kind: WorkItemSpecEdit.SETTING.setting,
        target_id: slot.item.id,
        target_version: latest.revision,
        note: `관리자가 쓴 설계서 위에 새 판을 올려요: "${row.title.slice(0, 80)}"`,
        payload: WorkItemSpecEdit.held(slot.item.id, row.title, latest, body.trim()).payload(),
      },
      now,
    );
    await new ApprovalRepository(tx).save(approval);
    await once.remember({ approvalId: approval.id });
    return approval.id;
  }
}
