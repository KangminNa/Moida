import {
  BaseEntity,
  Conflict,
  DomainEvent,
  RuleViolation,
  TableEntity,
  ValueList,
} from '../../platform';
import { GrantLineView, JoinResultView } from '../room/room.view';
import { GRANT_ROLE, type GrantNew, type GrantRow } from '../workshop.tables';
import type { GrantTarget } from './grant-target';

// 참여 (workshop.grants, docs/작업장.md 12.2 · 12.3): 회원 한 사람의 프로젝트 하나 또는 작업 하나의 권한.
//   주인의 초대: invited(회원 없음) → 회원이 받으면 active. 주인이 보낸 초대가 승인이다
//   링크로 청함: requested → 주인이 approve하면 active, reject하면 declined
//   빼기: left (올린 것은 남고 이름만 "나간 참여자")
// 살아 있는 참여(requested · active)는 (회원, 대상)마다 하나 (DB 유일 색인, 겹치면 409 already_joined)
export class Grant extends TableEntity<GrantRow, GrantNew> {
  static readonly CHANGED = 'workshop.grant.changed';

  static invite(spaceId: string, target: GrantTarget, role: string, now: Date): Grant {
    return Grant.start(spaceId, target, Grant.role(role), null, 'invited', 'invite', now);
  }

  static request(
    spaceId: string,
    target: GrantTarget,
    role: string,
    memberId: string,
    now: Date,
  ): Grant {
    return Grant.start(spaceId, target, Grant.role(role), memberId, 'requested', 'link', now);
  }

  static restore(row: GrantRow): Grant {
    return new Grant(row);
  }

  get memberId(): string | null {
    return this.row.member_id;
  }

  get target(): { projectId: string | null; roomId: string | null } {
    return { projectId: this.row.project_id, roomId: this.row.room_id };
  }

  /** 회원이 초대를 받는다 */
  join(memberId: string, now: Date): void {
    if (this.row.state !== 'invited')
      throw new Conflict('이미 끝난 초대예요').because('invite_used');
    this.put('member_id', memberId);
    this.settle('active', now);
  }

  /** 주인이 청한 참여를 정한다 */
  decide(approve: boolean, now: Date): void {
    if (this.row.state !== 'requested')
      throw new Conflict('이미 정한 참여예요').because('already_decided');
    this.settle(approve ? 'active' : 'declined', now);
  }

  /** 권한 바꾸기 (끝난 참여는 바꾸지 않는다) */
  changeRole(role: string): void {
    if (this.row.state === 'left' || this.row.state === 'declined')
      throw new Conflict('끝난 참여예요').because('grant_closed');
    this.put('role', Grant.role(role));
    this.changed();
  }

  /** 빼기. 이미 끝났으면 그대로 */
  remove(now: Date): void {
    if (this.row.state === 'left' || this.row.state === 'declined') return;
    this.settle('left', now);
  }

  /** 주인이 보는 한 줄 (주소는 부른 쪽이 회원 주소록 · 초대에서 읽어 넘긴다) */
  view(email: string | null): GrantLineView {
    return new GrantLineView(this.row, email);
  }

  /** 회원에게 돌려주는 결과 */
  result(): JoinResultView {
    return new JoinResultView(this.row);
  }

  private settle(state: GrantRow['state'], now: Date): void {
    this.put('state', state);
    this.put('decided_at', now);
    this.changed();
  }

  private changed(): void {
    this.record(
      new DomainEvent(Grant.CHANGED, 1, this.row.space_id, {
        grantId: this.id,
        state: this.row.state,
        roomId: this.row.room_id,
        projectId: this.row.project_id,
      }),
    );
  }

  private static start(
    spaceId: string,
    target: GrantTarget,
    role: GrantRow['role'],
    memberId: string | null,
    state: GrantRow['state'],
    via: GrantRow['via'],
    now: Date,
  ): Grant {
    const grant = new Grant(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        member_id: memberId,
        project_id: target.projectId,
        room_id: target.roomId,
        role,
        state,
        via,
        decided_at: null,
        created_at: now,
      },
      true,
    );
    grant.changed();
    return grant;
  }

  private static role(role: string): GrantRow['role'] {
    if (!ValueList.has(GRANT_ROLE, role))
      throw new RuleViolation(`권한은 ${GRANT_ROLE.join(' · ')} 중 하나예요`).because('grant_role');
    return role;
  }
}
