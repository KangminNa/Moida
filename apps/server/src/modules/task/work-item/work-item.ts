import {
  BaseEntity,
  type ColumnRules,
  DomainEvent,
  RuleViolation,
  TableEntity,
  type Unchecked,
  ValueList,
} from '../../platform';
import {
  WORK_ITEM_KIND,
  WORK_ITEM_STATUS,
  type WorkItemNew,
  type WorkItemRow,
  type WorkItemStage,
} from '../task.tables';
import { WorkItemView } from './work-item.view';
import { WorkItemSpecs } from './work-item-specs.policy';
import { WorkItemStages } from './work-item-stages.policy';

/** 에이전트의 단계 넘기기 (MCP work_item_advance) */
export type WorkItemStep = {
  /** 거칠 단계 목록: 비었을 때 한 번만 정한다 */
  stages?: readonly string[];
  /** 갈 단계 (없으면 다음 단계) */
  to?: string;
  /** 마지막 단계를 끝냈다 */
  done?: boolean;
};

/** 넘기기의 결과: 넘겼음 · 배포 단계라 승인을 기다려야 함 */
export type WorkItemMove = 'moved' | 'needs_approval';

// 일감 하나 (task.work_items, docs/운영.md 13.3 · P3): 프로젝트 안의 일. 거칠 단계(stages)와 지금 단계(stage)를 들고,
// 단계마다 맡긴 일(task.tasks)은 payload.work_item_id로 이 일감을 가리킨다. 지우지 않는다 (그만두면 dropped).
// 관리자는 모든 칸을 고치고, 에이전트(Moda)는 단계만 넘긴다: 건너뛰기 없음 · 되돌아가기 됨 · 배포(ship)는 승인 뒤 (원칙 7)
export class WorkItem extends TableEntity<WorkItemRow, WorkItemNew> {
  static readonly CHANGED = 'task.work_item.changed';
  static readonly TITLE_MAX = 200;
  static readonly DESCRIPTION_MAX = 4000;
  static readonly DONE_WHEN_MAX = 10;
  static readonly DONE_WHEN_LINE_MAX = 300;
  static readonly ISSUE_URL_MAX = 500;

  /** 관리자가 정하는 칸과 그 규칙 (상태 · 단계는 edit이 따로 본다) */
  private static readonly RULES: ColumnRules<WorkItemRow> = {
    title: (value) => {
      const title = value.trim();
      if (title.length < 1 || title.length > WorkItem.TITLE_MAX)
        throw new RuleViolation(`제목은 1~${WorkItem.TITLE_MAX}자예요`);
      return title;
    },
    kind: (value) => {
      if (!ValueList.has(WORK_ITEM_KIND, value))
        throw new RuleViolation(`종류는 ${WORK_ITEM_KIND.join(' · ')} 중 하나예요`);
      return value;
    },
    description: (value) => {
      const text = value.trim();
      if (text.length > WorkItem.DESCRIPTION_MAX)
        throw new RuleViolation(`설명은 ${WorkItem.DESCRIPTION_MAX}자까지예요`);
      return text;
    },
    done_when: (value) => {
      const lines = value.map((v) => v.trim()).filter(Boolean);
      if (lines.length > WorkItem.DONE_WHEN_MAX)
        throw new RuleViolation(`완료 조건은 ${WorkItem.DONE_WHEN_MAX}줄까지예요`);
      if (lines.some((l) => l.length > WorkItem.DONE_WHEN_LINE_MAX))
        throw new RuleViolation(`완료 조건 한 줄은 ${WorkItem.DONE_WHEN_LINE_MAX}자까지예요`);
      return lines;
    },
    issue_url: (value) => {
      const url = value?.trim() ?? '';
      if (url === '') return null;
      if (!/^https:\/\/\S+$/.test(url) || url.length > WorkItem.ISSUE_URL_MAX)
        throw new RuleViolation(`이슈 주소는 https로 시작하는 ${WorkItem.ISSUE_URL_MAX}자까지예요`);
      return url;
    },
    stages: (value) => WorkItemStages.listOf(value),
  };

  /** 관리자가 만든다 (대화에서 만들면 그 대화) */
  static open(
    spaceId: string,
    projectId: string,
    chatId: string | null,
    fields: Partial<Unchecked<WorkItemRow>>,
    now: Date,
  ): WorkItem {
    const item = new WorkItem(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        project_id: projectId,
        chat_id: chatId,
        title: '',
        kind: 'feature',
        created_at: now,
        updated_at: now,
      },
      true,
    );
    item.accept(fields, WorkItem.RULES);
    if (fields.stages !== undefined) item.put('stages_by', 'owner');
    item.record(item.changed());
    return item;
  }

  /**
   * 코드 작업이 열리면 (C, docs/작업장.md 17.3, task.work_item.requested): 그 작업의 일감 하나.
   * 작업마다 하나 (DB 유일 색인 work_items_room). 단계는 Moda가 정한다
   */
  static forRoom(
    spaceId: string,
    projectId: string,
    roomId: string,
    fields: { title: string; description: string },
    now: Date,
  ): WorkItem {
    const item = WorkItem.open(
      spaceId,
      projectId,
      null,
      {
        title: fields.title.slice(0, WorkItem.TITLE_MAX),
        description: fields.description.slice(0, WorkItem.DESCRIPTION_MAX),
      },
      now,
    );
    item.put('room_id', roomId);
    return item;
  }

  static restore(row: WorkItemRow): WorkItem {
    return new WorkItem(row);
  }

  get projectId(): string {
    return this.row.project_id;
  }

  get closed(): boolean {
    return this.row.status === 'done' || this.row.status === 'dropped';
  }

  /** 지금 단계 (시작 전이면 null) */
  get stage(): WorkItemStage | null {
    return this.row.stage ?? null;
  }

  /**
   * 관리자의 고치기: 칸 · 단계 목록 · 지금 단계 · 상태. 관리자가 정하면 배포 단계도 그대로다 (관리자의 손이 승인).
   * active는 단계가 있어야 하고(없으면 첫 단계), done · dropped는 닫힌 때를 적고 다시 열면 지운다
   */
  edit(
    changes: Partial<Unchecked<WorkItemRow>>,
    move: { status?: string; stage?: string | null },
    now: Date,
  ): void {
    const before = this.row;
    this.accept(changes, WorkItem.RULES);
    if (changes.stages !== undefined && before.stages.join() !== this.row.stages.join())
      this.put('stages_by', 'owner');
    if (move.stage !== undefined) {
      const stage = move.stage === null ? null : WorkItemStages.stageOf(move.stage);
      if (stage !== null) WorkItemStages.assertInPlan(this.row.stages, stage);
      if (stage !== this.stage) this.put('stage', stage);
    } else if (this.stage !== null && changes.stages !== undefined)
      WorkItemStages.assertInPlan(this.row.stages, this.stage);
    if (move.status !== undefined) {
      if (!ValueList.has(WORK_ITEM_STATUS, move.status))
        throw new RuleViolation(`상태는 ${WORK_ITEM_STATUS.join(' · ')} 중 하나예요`);
      this.setStatus(move.status, now);
    }
    if (this.row.status === 'active' && this.stage === null)
      this.put('stage', WorkItemStages.planOf(this.row.stages)[0] ?? null);
    if (this.row === before) return;
    this.touch(now);
  }

  /**
   * 에이전트의 단계 넘기기 (work_item_advance). 단계 목록은 비었을 때만 정하고(stages_by agent),
   * 갈 단계가 배포(ship)면 넘기지 않고 needs_approval을 돌려준다 (서비스가 승인을 올린다).
   * done은 마지막 단계에서만: 배포가 마지막이면(이미 승인됨) 끝, 아니면 관리자 확인 대기(review).
   * 설계 → 개발은 설계서가 있어야 한다 (specRevision, P8 WorkItemSpecs)
   */
  advance(step: WorkItemStep, now: Date, specRevision: number): WorkItemMove {
    if (this.closed) throw new RuleViolation('끝났거나 그만둔 일감이에요');
    if (step.stages !== undefined) this.planBy(step.stages);
    const plan = WorkItemStages.planOf(this.row.stages);
    if (step.done) {
      if (step.to !== undefined) throw new RuleViolation('to와 done은 함께 보내지 않아요');
      if (this.stage === null || this.stage !== plan[plan.length - 1])
        throw new RuleViolation(`마지막 단계(${plan[plan.length - 1]})에서만 끝낼 수 있어요`);
      this.setStatus(this.stage === WorkItemStages.SHIP ? 'done' : 'review', now);
      this.touch(now);
      return 'moved';
    }
    const to =
      step.to === undefined
        ? WorkItemStages.nextOf(plan, this.stage)
        : WorkItemStages.stageOf(step.to);
    if (to === null) throw new RuleViolation('마지막 단계예요: 끝났으면 done으로 보내요');
    WorkItemStages.assertMove(plan, this.stage, to);
    WorkItemSpecs.assertMove(this.row.stages, this.stage, to, specRevision);
    if (to === WorkItemStages.SHIP && this.stage !== WorkItemStages.SHIP) {
      if (step.stages !== undefined) this.touch(now);
      return 'needs_approval';
    }
    this.moveTo(to, now);
    return 'moved';
  }

  /** 승인한 배포 단계로 (설정 바꾸기 work_item ship): 바로 앞 단계까지 왔을 때만 */
  ship(now: Date): void {
    if (this.closed) throw new RuleViolation('끝났거나 그만둔 일감이에요');
    const plan = WorkItemStages.planOf(this.row.stages);
    if (!plan.includes(WorkItemStages.SHIP)) throw new RuleViolation('배포 단계가 없는 일감이에요');
    WorkItemStages.assertMove(plan, this.stage, WorkItemStages.SHIP);
    this.moveTo(WorkItemStages.SHIP, now);
  }

  /**
   * 관리자가 시안 고르기 카드에서 고른 시안 (docs/운영.md 13.4, P4): 개발 단계의 출발점. 디자인 단계에 있으면
   * 다음 단계로 넘긴다 (다음이 배포면 넘기지 않는다: 배포는 승인 뒤). 끝났거나 그만둔 일감에는 고르지 않는다
   */
  pickDesign(outputId: string, now: Date): void {
    if (this.closed) throw new RuleViolation('끝났거나 그만둔 일감이에요');
    this.put('design_output_id', outputId);
    const next =
      this.stage === WorkItemStages.DESIGN
        ? WorkItemStages.nextOf(WorkItemStages.planOf(this.row.stages), this.stage)
        : null;
    if (next !== null && next !== WorkItemStages.SHIP) this.moveTo(next, now);
    else this.touch(now);
  }

  /** 설계서에 새 판이 쌓였다: 고친 때만 바꿔 화면이 다시 읽게 (P8) */
  specWritten(now: Date): void {
    this.touch(now);
  }

  view(): WorkItemView {
    return new WorkItemView(this.row);
  }

  private planBy(value: readonly string[]): void {
    const next = WorkItemStages.listOf(value);
    if (this.row.stages.length > 0) {
      if (next.join() === this.row.stages.join()) return;
      throw new RuleViolation('단계 목록은 이미 정했어요: 바꾸는 것은 관리자만 해요');
    }
    if (this.stage !== null && !next.includes(this.stage))
      throw new RuleViolation(`지금 단계(${this.stage})가 목록에 없어요`);
    this.put('stages', next);
    this.put('stages_by', 'agent');
  }

  private moveTo(to: WorkItemStage, now: Date): void {
    this.put('stage', to);
    if (this.row.status !== 'active') this.put('status', 'active');
    this.touch(now);
  }

  private setStatus(status: WorkItemRow['status'], now: Date): void {
    if (status === this.row.status) return;
    this.put('status', status);
    const closing = status === 'done' || status === 'dropped';
    if (closing && this.row.closed_at === null) this.put('closed_at', now);
    if (!closing && this.row.closed_at !== null) this.put('closed_at', null);
  }

  private touch(now: Date): void {
    this.put('updated_at', now);
    this.record(this.changed());
  }

  private changed(): DomainEvent {
    return new DomainEvent(WorkItem.CHANGED, 1, this.row.space_id, {
      workItemId: this.id,
      projectId: this.row.project_id,
      status: this.row.status ?? 'waiting',
      stage: this.row.stage ?? null,
    });
  }
}
