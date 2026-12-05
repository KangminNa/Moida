import { GRANT_ROLE, type GrantRow, type RoomRow } from '../workshop.tables';

/** 권한 하나 */
type Role = GrantRow['role'];

// 작업의 권한 (docs/작업장.md 12.2, W-D13): 그 작업의 참여가 있으면 그것, 없으면 그 프로젝트의 참여.
// 권한은 차례가 있다: view < comment < edit < request < talk (뒤의 것은 앞의 것을 모두 할 수 있다).
// 참여하지 않은 작업은 있는지도 알리지 않는다 (RoomQuery가 404)
export class RoomAccess {
  private constructor(readonly role: Role) {}

  /** 살아 있는 참여들(이 회원의, active만)에서 이 작업의 권한. 없으면 null */
  static of(
    room: Readonly<Pick<RoomRow, 'id' | 'project_id'>>,
    grants: readonly Readonly<Pick<GrantRow, 'room_id' | 'project_id' | 'role' | 'state'>>[],
  ): RoomAccess | null {
    const live = grants.filter((g) => g.state === 'active');
    const own = live.find((g) => g.room_id === room.id);
    if (own) return new RoomAccess(own.role);
    const viaProject =
      room.project_id === null ? undefined : live.find((g) => g.project_id === room.project_id);
    return viaProject ? new RoomAccess(viaProject.role) : null;
  }

  /** 이 일을 할 수 있는 권한인가 */
  allows(need: Role): boolean {
    return GRANT_ROLE.indexOf(this.role) >= GRANT_ROLE.indexOf(need);
  }
}
