import { Injectable } from '@nestjs/common';
import {
  Actor,
  Database,
  EntityService,
  Idempotency,
  RuleViolation,
  type Sql,
} from '../../platform';
import { ProjectQuery } from '../../task';
import { TemplateQuery } from '../template/template.query';
import { Room } from './room';
import type { CreateRoomInput, EditRoomInput } from './room.input';
import { RoomRepository } from './room.repository';
import type { RoomView } from './room.view';

// 작업 쓰기 (docs/작업장.md 12.4): 주인만 만들고 고치고 보관한다. 프로젝트는 task의 보관하지 않은 것만 (없으면 404)
@Injectable()
export class RoomService extends EntityService<Room> {
  private static readonly CREATE = 'room_create';
  private static readonly OPEN = 'room_open';
  /** Moda 에이전트가 하루(24시간)에 여는 작업 수 (C-D4) */
  static readonly AGENT_DAILY = 10;

  constructor(
    db: Database,
    private readonly projects: ProjectQuery,
    private readonly templates: TemplateQuery,
  ) {
    super(db);
  }

  protected store(tx: Sql): RoomRepository {
    return new RoomRepository(tx);
  }

  async create(actor: Actor, req: CreateRoomInput): Promise<RoomView> {
    actor.assertOwner();
    return this.openRoom(actor, req, 'owner');
  }

  /**
   * MCP room_open (C2, docs/작업장.md 17.4): Moda 에이전트가 프로젝트에 작업을 승인 없이 연다. 하루 10개(422 room_daily),
   * 관리자에게 알림. Moda 에이전트인지 · 프로젝트가 살아 있는지는 task의 ProjectQuery.forRoom이 본다
   */
  async openByAgent(actor: Actor, req: CreateRoomInput): Promise<RoomView> {
    actor.assertCan(Actor.AGENT);
    return this.openRoom(actor, req, 'agent');
  }

  private async openRoom(
    actor: Actor,
    req: CreateRoomInput,
    by: 'owner' | 'agent',
  ): Promise<RoomView> {
    const spaceId = actor.requireSpace();
    const projectId = req.fields.project_id;
    const project =
      typeof projectId === 'string' ? await this.projects.forRoom(actor, projectId) : null;
    if (req.kind === 'code' && !project?.hasRepo)
      throw new RuleViolation('코드 작업은 저장소가 있는 프로젝트에 만들어요').because(
        'room_project',
      );
    return this.transaction(async (tx) => {
      const repo = new RoomRepository(tx);
      const scope = by === 'agent' ? RoomService.OPEN : RoomService.CREATE;
      const once = new Idempotency(tx, spaceId, req.requestId, scope);
      const before = await once.previous();
      if (before) return (await repo.load(spaceId, String(before.roomId))).view();
      const now = new Date();
      if (by === 'agent') {
        const since = new Date(now.getTime() - 24 * 60 * 60 * 1000);
        if ((await repo.lockAgentOpens(spaceId, since)) >= RoomService.AGENT_DAILY)
          throw new RuleViolation(
            `Moda 에이전트는 하루 ${RoomService.AGENT_DAILY}개까지 작업을 열어요`,
          ).because('room_daily');
      }
      const room = Room.open({ spaceId, kind: req.kind, by }, req.fields, now);
      await repo.save(room);
      await once.remember({ roomId: room.id });
      return room.view();
    });
  }

  async edit(actor: Actor, req: EditRoomInput): Promise<RoomView> {
    const projectId = req.changes.project_id;
    if (typeof projectId === 'string') {
      actor.assertOwner();
      await this.projects.assertLive(actor, projectId);
    }
    // 보관할 때 회고(W4a)를 열지 정하려고 고른 템플릿 수를 먼저 센다
    const templates = req.archived === true ? await this.templates.pickedCount(actor, req.id) : 0;
    const room = await this.changeAsOwner(actor, req, (r) => {
      const now = new Date();
      r.edit(req.changes, now);
      if (req.archived !== null) r.archive(req.archived, now, templates);
    });
    return room.view();
  }
}
