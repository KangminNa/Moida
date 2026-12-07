import { Injectable } from '@nestjs/common';
import {
  Actor,
  AttemptLimiter,
  BaseQuery,
  Database,
  Forbidden,
  MemberActor,
  MemberDirectory,
  NotFound,
  RoomKeyActor,
  RoomTalks,
  RuleViolation,
  type Sql,
} from '../../platform';
import { TaskRoomQuery } from '../../task';
import { ReviewQuery } from '../review/review.query';
import { TalkGate } from '../talk/talk-gate.policy';
import { rooms } from '../workshop.schema';
import type { GrantRow, InviteRow, JoinLinkRow, RoomRow } from '../workshop.tables';
import type { ProjectRoomsInput, RoomListInput } from './room.input';
import {
  GrantLineView,
  GrantListView,
  MemberRoomListView,
  MemberRoomView,
  RoomDetailView,
  RoomListView,
  RoomView,
  ToolRoomListView,
} from './room.view';
import { RoomAccess } from './room-access.policy';
import { RoomSeat } from './room-seat.policy';

/** 참여 한 줄 + 받지 않은 초대의 주소 */
type GrantWithInvite = GrantRow & { invite_email: InviteRow['email'] };

// 작업 읽기 (docs/작업장.md 12.4 · 12.5): 주인은 공간의 모든 작업, 회원은 참여한 작업만 (권한은 RoomAccess)
@Injectable()
export class RoomQuery extends BaseQuery {
  /** 회원의 AI(W3d)의 쓰기: 토큰마다 한 시간 120번 (서버 메모리) */
  private static readonly AI_WRITES = new AttemptLimiter(120, 60 * 60_000);

  constructor(
    db: Database,
    private readonly directory: MemberDirectory,
    private readonly work: TaskRoomQuery,
    private readonly talks: RoomTalks,
  ) {
    super(db);
  }

  /** 목록 (주인): 프로젝트로 거를 수 있다 */
  async list(actor: Actor, req: RoomListInput): Promise<RoomListView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const rows = await this.sql<RoomRow[]>`
      SELECT * FROM workshop.rooms WHERE space_id = ${spaceId}
        ${req.projectId === null ? this.sql`` : this.sql`AND project_id = ${req.projectId}`}
      ORDER BY created_at DESC LIMIT 200`;
    return new RoomListView(rows.map((r) => new RoomView(r)));
  }

  /** MCP project_rooms (C2): 프로젝트의 보관하지 않은 작업. 에이전트가 읽는다 */
  async forProject(actor: Actor, req: ProjectRoomsInput): Promise<ToolRoomListView> {
    actor.assertCan(Actor.AGENT);
    const rows = await this.sql<RoomRow[]>`
      SELECT * FROM workshop.rooms
      WHERE space_id = ${actor.requireSpace()} AND project_id = ${req.projectId} AND state = 'active'
      ORDER BY created_at DESC LIMIT 100`;
    return new ToolRoomListView(rows);
  }

  /** 하나 (주인): 작업 · 이 작업과 그 프로젝트의 참여 · 살아 있는 참여 링크 */
  async one(actor: Actor, id: string): Promise<RoomDetailView> {
    const room = await this.owned(actor, id);
    const grants = await this.sql<GrantWithInvite[]>`
      SELECT g.*, i.email AS invite_email FROM workshop.grants g
      LEFT JOIN workshop.invites i ON i.grant_id = g.id
      WHERE g.space_id = ${room.space_id}
        AND (g.room_id = ${room.id} OR (${room.project_id}::uuid IS NOT NULL AND g.project_id = ${room.project_id}))
      ORDER BY g.created_at`;
    const [link] = await this.sql<JoinLinkRow[]>`
      SELECT * FROM workshop.join_links
      WHERE room_id = ${room.id} AND disabled_at IS NULL AND expires_at > ${new Date()}`;
    const now = new Date();
    const spent = await this.talks.spent(this.sql, room.space_id, room.id, now);
    return new RoomDetailView(
      new RoomView(room),
      await this.lines(grants),
      link ?? null,
      room.talk_budget_micros,
      spent,
      TalkGate.month(now),
      {
        on: room.review_first,
        daily: room.review_daily,
        today: await ReviewQuery.today(this.sql, room.id, now),
      },
      room.retro,
    );
  }

  /** 참여 목록 (주인): 한 대상의 참여. requested면 청한 참여만 (대상이 없으면 공간 전체, 승인 화면) */
  async grants(
    actor: Actor,
    target: { projectId: string | null; roomId: string | null; requested: boolean },
  ): Promise<GrantListView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const rows = await this.sql<GrantWithInvite[]>`
      SELECT g.*, i.email AS invite_email FROM workshop.grants g
      LEFT JOIN workshop.invites i ON i.grant_id = g.id
      WHERE g.space_id = ${spaceId}
        ${target.projectId === null && target.roomId === null ? this.sql`` : this.sql`AND coalesce(g.project_id, g.room_id) = ${target.projectId ?? target.roomId}`}
        ${target.requested ? this.sql`AND g.state = 'requested'` : this.sql``}
      ORDER BY g.created_at LIMIT 500`;
    return new GrantListView(await this.lines(rows));
  }

  /** 주인의 쓰기 앞에: 공간의 보관하지 않은 작업 (없으면 404, 보관했으면 422) */
  async assertOpen(actor: Actor, id: string): Promise<void> {
    const room = await this.owned(actor, id);
    if (room.state === 'archived')
      throw new RuleViolation('보관한 작업이에요').because('room_archived');
  }

  /** 내가 참여한 작업들 (회원): 작업의 참여 또는 프로젝트의 참여로 */
  async mine(actor: Actor): Promise<MemberRoomListView> {
    const me = MemberActor.require(actor);
    const grants = await this.live(me.id);
    const ids = new Set(grants.map((g) => g.room_id).filter((id): id is string => id !== null));
    const projects = grants.map((g) => g.project_id).filter((id): id is string => id !== null);
    const rows = await this.sql<RoomRow[]>`
      SELECT * FROM workshop.rooms
      WHERE space_id = ${me.memberSpaceId} AND state = 'active'
        AND (id = ANY(${[...ids]}::uuid[]) OR project_id = ANY(${projects}::uuid[]))
      ORDER BY updated_at DESC LIMIT 200`;
    return new MemberRoomListView(
      rows.flatMap((r) => {
        const access = RoomAccess.of(r, grants);
        return access ? [new MemberRoomView(new RoomView(r), access.role)] : [];
      }),
    );
  }

  /** 작업 하나 (회원): 참여하지 않았으면 404 */
  async forMember(actor: Actor, id: string): Promise<MemberRoomView> {
    const [room, access] = await this.memberAccess(actor, id);
    return new MemberRoomView(new RoomView(room), access.role);
  }

  /** 회원의 작업과 권한 (참여하지 않았거나 보관했으면 404). 결과물 · 댓글 쓰기가 같은 판단을 쓴다 */
  async memberAccess(actor: Actor, id: string): Promise<[RoomRow, RoomAccess]> {
    const me = MemberActor.require(actor);
    const room = await this.row(rooms, { id, space_id: me.memberSpaceId, state: 'active' });
    const access = room ? RoomAccess.of(room, await this.live(me.id)) : null;
    if (!room || !access) throw new NotFound('없는 작업이에요');
    return [room, access];
  }

  /**
   * 결과물 · 판 · 댓글을 쓰는 자리 (주인 · 회원 함께, 12.2): 주인은 공간의 작업, 회원은 참여한 작업 (아니면 404).
   * open이면 보관한 작업은 422 (읽기는 보관해도 주인만 본다: 회원은 memberAccess가 404)
   */
  async seat(actor: Actor, id: string, open: boolean): Promise<RoomSeat> {
    if (actor.kind === 'agent') {
      // 에이전트는 그 일이 가리키는 작업만 (W1b-3). 다른 작업은 있는지도 알리지 않는다
      if ((await this.work.roomOf(actor)) !== id) throw new NotFound('없는 작업이에요');
      const room = await this.row(rooms, { id, space_id: actor.requireSpace() });
      if (!room) throw new NotFound('없는 작업이에요');
      if (open && room.state === 'archived')
        throw new RuleViolation('보관한 작업이에요').because('room_archived');
      return RoomSeat.agent(room, actor.id ?? '');
    }
    if (actor instanceof RoomKeyActor) {
      // 회원의 AI (W3d): 토큰이 열린 작업 하나만. 쓰기는 토큰마다 한 시간 120번
      if (actor.roomId !== id) throw new NotFound('없는 작업이에요');
      const [room, access] = await this.memberAccess(actor, id);
      if (open) RoomQuery.AI_WRITES.hit(actor.keyId);
      return RoomSeat.memberAi(room, access, actor.id ?? '');
    }
    if (actor.kind !== 'owner') {
      const [room, access] = await this.memberAccess(actor, id);
      return RoomSeat.member(room, access, MemberActor.require(actor).id);
    }
    const room = await this.owned(actor, id);
    if (open && room.state === 'archived')
      throw new RuleViolation('보관한 작업이에요').because('room_archived');
    return RoomSeat.owner(room, actor.id);
  }

  /**
   * 회원의 대화(W3c)를 쓰는 자리: 대화 권한 이상의 회원과 그 회원. 관리자 · 에이전트는 403 (관리자는 콘솔의 대화),
   * 참여하지 않았거나 보관한 작업은 404
   */
  async talkSeat(actor: Actor, id: string): Promise<[RoomSeat, string]> {
    if (actor.kind === 'owner' || actor.kind === 'agent')
      throw new Forbidden('member', '회원의 대화예요. 관리자는 콘솔의 대화를 써요');
    const seat = await this.seat(actor, id, true);
    seat.assertMay('talk');
    return [seat, MemberActor.require(actor).id];
  }

  /** 에이전트: 그 일이 가리키는 작업 (회원의 AI(W3d)는 토큰이 열린 작업) (대화를 열 때 고른 작업 · 일의 payload.room_id). 없으면 422 no_room */
  async workRoom(actor: Actor): Promise<string> {
    if (actor instanceof RoomKeyActor) return actor.roomId;
    const id = await this.work.roomOf(actor);
    if (id === null) throw new RuleViolation('이 일에는 작업장의 작업이 없어요').because('no_room');
    return id;
  }

  private async owned(actor: Actor, id: string): Promise<RoomRow> {
    actor.assertOwner();
    const room = await this.row(rooms, { id, space_id: actor.requireSpace() });
    if (!room) throw new NotFound('없는 작업이에요');
    return room;
  }

  private live(memberId: string): Promise<GrantRow[]> {
    return this.sql<GrantRow[]>`
      SELECT * FROM workshop.grants WHERE member_id = ${memberId} AND state = 'active'`;
  }

  /** 참여 줄마다 주소: 받은 참여는 회원 주소록, 받지 않은 초대는 초대한 주소 */
  private async lines(rows: readonly GrantWithInvite[]): Promise<GrantLineView[]> {
    const ids = rows.map((r) => r.member_id).filter((id): id is string => id !== null);
    const profiles = await this.directory.profiles(this.sql, ids);
    return rows.map(
      (r) =>
        new GrantLineView(
          r,
          r.member_id === null ? r.invite_email : (profiles.get(r.member_id)?.email ?? null),
        ),
    );
  }

  /** 보관하지 않은 작업의 프로젝트 · 사이트 (C, platform JobRooms: task의 스케줄 · browse 일의 대상). 없으면 null */
  static async liveRoom(
    sql: Sql,
    spaceId: string,
    roomId: string,
  ): Promise<{ projectId: string | null; siteId: string | null } | null> {
    const [row] = await sql<{ project_id: string | null; site_id: string | null }[]>`
      SELECT project_id, site_id FROM workshop.rooms
      WHERE id = ${roomId} AND space_id = ${spaceId} AND state = 'active'`;
    return row ? { projectId: row.project_id, siteId: row.site_id } : null;
  }

  /** 일들이 연 작업 (회차에 연 작업 카드, 2026-12-07, platform JobRooms: task의 대화 상세). 연 순서대로 */
  static async openedBy(
    sql: Sql,
    spaceId: string,
    taskIds: readonly string[],
    penpotUrl: (teamId: string, fileId: string) => string,
  ): Promise<
    { taskId: string; id: string; name: string; kind: string; state: string; link: string | null }[]
  > {
    // 여는 곳 (2026-12-07): 코드 작업은 마지막 링크 버전(PR), 디자인 작업은 적용하지 않은 마지막 AI 사본
    const rows = await sql<
      (Pick<RoomRow, 'id' | 'name' | 'kind' | 'state' | 'penpot_team_id'> & {
        opened_task_id: string;
        pr: string | null;
        ai_file_id: string | null;
      })[]
    >`
      SELECT r.id, r.name, r.kind, r.state, r.penpot_team_id, r.opened_task_id,
        (SELECT v.link->>'url' FROM workshop.item_versions v
           JOIN workshop.items i ON i.id = v.item_id
          WHERE i.room_id = r.id AND v.link IS NOT NULL
          ORDER BY v.created_at DESC, v.id DESC LIMIT 1) AS pr,
        (SELECT d.ai_file_id FROM workshop.design_files d
          WHERE d.room_id = r.id AND d.applied_at IS NULL
          ORDER BY d.id DESC LIMIT 1) AS ai_file_id
      FROM workshop.rooms r
      WHERE r.space_id = ${spaceId} AND r.opened_task_id = ANY(${taskIds as string[]}::uuid[])
      ORDER BY r.id`;
    return rows.map((r) => ({
      taskId: r.opened_task_id,
      id: r.id,
      name: r.name,
      kind: r.kind,
      state: r.state,
      link:
        r.kind === 'code'
          ? r.pr
          : r.kind === 'design' && r.ai_file_id && r.penpot_team_id
            ? penpotUrl(r.penpot_team_id, r.ai_file_id)
            : null,
    }));
  }
}
