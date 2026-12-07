import {
  BaseEntity,
  type ColumnRules,
  DomainEvent,
  RuleViolation,
  TableEntity,
  type Unchecked,
} from '../../platform';
import type { RoomKind, RoomNew, RoomRow } from '../workshop.tables';
import { RoomView } from './room.view';

// 작업 하나 (workshop.rooms, docs/작업장.md 12.2 · 17장): 사람과 에이전트가 결과물을 판으로 쌓는 곳.
// 종류(디자인 · 코드 · 브라우저, C)는 만들 때 정하고 바꾸지 않는다 (W-D16, DB 트리거도 막는다). 옛 blog는 값으로만 남고 새로 만들지 않는다.
// 프로젝트는 id만 (task.projects, 외래키 없음). 코드 작업은 저장소가 있는 프로젝트에만, 사이트는 브라우저 작업에만.
// 지우지 않고 보관한다: 보관한 작업에는 새 결과물 · 판 · 참여가 생기지 않는다
export class Room extends TableEntity<RoomRow, RoomNew> {
  static readonly CHANGED = 'workshop.room.changed';
  /** 새로 열린 작업 (C): 코드 작업이면 task가 그 프로젝트의 일감을 만든다 */
  static readonly OPENED = 'workshop.room.opened';
  /** 새로 만들 수 있는 종류 (C-D2). blog는 옛 작업의 값으로만 */
  static readonly OPEN_KINDS: readonly RoomKind[] = ['design', 'code', 'browser'];
  /** 회고는 급하지 않다: 검토(-3)보다 뒤 */
  private static readonly RETRO_PRIORITY = -5;

  private static readonly RULES: ColumnRules<RoomRow> = {
    project_id: (v) => (v === null || v === undefined || v === '' ? null : String(v)),
    // 브라우저 작업의 사이트 (browser-tabs의 사이트 id, C). 맡긴 browse 일의 대상이 비면 이 사이트로 채운다
    site_id: (v) => (v === null || v === undefined || v === '' ? null : String(v)),
    name: (v) => {
      const name = String(v ?? '').trim();
      if (name.length < 1 || name.length > 60) throw new RuleViolation('이름은 1~60자예요');
      return name;
    },
    goal: (v) => {
      const goal = String(v ?? '').trim();
      if (goal.length > 500) throw new RuleViolation('목표는 500자까지예요');
      return goal;
    },
    // 회원 대화의 이번 달 예산 (USD micros, W3c). null이면 닫힘
    talk_budget_micros: (v) => {
      if (v === null || v === undefined) return null;
      const micros = Number(v);
      if (!Number.isInteger(micros) || micros < 1 || micros > Room.BUDGET_MAX)
        throw new RuleViolation('대화 예산은 0보다 크고 1000 USD까지예요').because('talk_budget');
      return micros;
    },
    // 검토 먼저 (W3e-2, docs/작업장.md 14.6): 켜면 회원 · 에이전트의 새 버전마다 검토 에이전트가 먼저 본다
    review_first: (v) => v === true,
    // 끝내면(보관) 고른 템플릿마다 새 버전 제안 일 (W4a, docs/작업장.md 15.1)
    retro: (v) => v !== false,
    review_daily: (v) => {
      const n = Number(v);
      if (!Number.isInteger(n) || n < 1 || n > 100)
        throw new RuleViolation('하루 검토 수는 1~100이에요').because('review_daily');
      return n;
    },
  };
  /** 대화 예산의 위 (USD 1000) */
  private static readonly BUDGET_MAX = 1_000_000_000;

  static open(
    fields: { spaceId: string; kind: string; by: RoomRow['opened_by']; task?: string | null },
    changes: Partial<Unchecked<RoomRow>>,
    now: Date,
  ): Room {
    const kind = Room.OPEN_KINDS.find((k) => k === fields.kind);
    if (!kind)
      throw new RuleViolation('종류는 design · code · browser 중 하나예요').because('room_kind');
    const room = new Room(
      {
        id: BaseEntity.newId(),
        space_id: fields.spaceId,
        project_id: null,
        kind,
        name: '',
        goal: '',
        state: 'active',
        talk_budget_micros: null,
        opened_by: fields.by,
        opened_task_id: fields.task ?? null,
        created_at: now,
        updated_at: now,
      },
      true,
    );
    room.accept({ goal: '', ...changes }, Room.RULES);
    room.assertShape();
    room.touch(now);
    room.record(
      new DomainEvent(Room.OPENED, 1, fields.spaceId, {
        roomId: room.id,
        kind,
        projectId: room.row.project_id,
        name: room.row.name,
        goal: room.row.goal,
        by: fields.by,
      }),
    );
    // 코드 작업은 그 프로젝트의 일감 하나와 이어진다 (task가 만든다, 작업마다 하나)
    if (kind === 'code' && room.row.project_id)
      room.record(
        new DomainEvent('task.work_item.requested', 1, fields.spaceId, {
          requestId: `room-open:${room.id}`,
          projectId: room.row.project_id,
          roomId: room.id,
          title: room.row.name,
          description: room.row.goal,
        }),
      );
    return room;
  }

  static restore(row: RoomRow): Room {
    return new Room(row);
  }

  get spaceId(): string {
    return this.row.space_id;
  }

  get projectId(): string | null {
    return this.row.project_id;
  }

  get archived(): boolean {
    return this.row.state === 'archived';
  }

  /** 이름 · 목표 · 프로젝트 · 대화 예산 고치기 */
  edit(changes: Partial<Unchecked<RoomRow>>, now: Date): void {
    this.accept(changes, Room.RULES);
    this.assertShape();
    this.touch(now);
  }

  /**
   * 보관하기 · 되돌리기. 처음 보관할 때 회고를 켰고(retro) 고른 템플릿(templates)이 있으면
   * 기획자 에이전트의 회고 일(room_retro)을 연다 (W4a, docs/작업장.md 15.1). 작업마다 한 번 (requestId)
   */
  archive(archived: boolean, now: Date, templates = 0): void {
    const opening = archived && !this.archived && this.row.retro && templates > 0;
    this.put('state', archived ? 'archived' : 'active');
    this.touch(now);
    if (!opening) return;
    this.record(
      new DomainEvent('task.task.requested', 1, this.row.space_id, {
        requestId: `room-retro:${this.id}`,
        kind: 'room_retro',
        title: `회고 · ${this.row.name}`.slice(0, 200),
        instruction: `보관한 작업을 돌아보고 고른 템플릿의 안내 · 규칙을 고칠 제안을 내요. room_id: ${this.id}`,
        payload: { room_id: this.id },
        priority: Room.RETRO_PRIORITY,
      }),
    );
  }

  /** 보관한 작업에는 쓰지 않는다 */
  assertOpen(): void {
    if (this.archived) throw new RuleViolation('보관한 작업이에요').because('room_archived');
  }

  get kind(): RoomKind {
    return this.row.kind;
  }

  /** 사이트는 브라우저 작업에만, 코드 작업은 프로젝트가 있어야 (DB CHECK도) */
  private assertShape(): void {
    if (this.row.site_id && this.row.kind !== 'browser')
      throw new RuleViolation('사이트는 브라우저 작업에만 정해요').because('room_site');
    if (this.row.kind === 'code' && !this.row.project_id)
      throw new RuleViolation('코드 작업은 저장소가 있는 프로젝트에 만들어요').because(
        'room_project',
      );
  }

  view(): RoomView {
    return new RoomView(this.row);
  }

  private touch(now: Date): void {
    this.put('updated_at', now);
    this.record(new DomainEvent(Room.CHANGED, 1, this.row.space_id, { roomId: this.id }));
  }
}
