import { AgentLogins } from '../../platform';
import { RoomAccess } from '../room/room-access.policy';
import type { GrantRow, PenpotMemberRole, RoomRow } from '../workshop.tables';
import type { PenpotPerson } from './penpot.gateway';

/** Penpot 팀에 있어야 할 회원 한 사람 */
export interface PenpotWant {
  readonly memberId: string;
  readonly email: string;
  readonly role: PenpotMemberRole;
}

// 맞추기 계획 (docs/작업장.md 13.7): Moida의 참여가 원본이고 Penpot 팀은 그것을 따른다.
// 역할: edit 이상 → editor, view · comment → viewer (관리자는 토큰의 프로필이라 팀 owner). 보관한 작업은 아무도 없다
export class PenpotPlan {
  /** 참여 권한 → Penpot 역할 */
  static role(access: RoomAccess): PenpotMemberRole {
    return access.allows('edit') ? 'editor' : 'viewer';
  }

  /** 있어야 할 회원들: 작업의 참여가 있으면 그것, 없으면 프로젝트의 참여 (RoomAccess). 주소가 없는 회원(탈퇴)은 뺀다 */
  static wanted(
    room: Readonly<RoomRow>,
    grants: readonly Readonly<GrantRow>[],
    emails: ReadonlyMap<string, string>,
  ): PenpotWant[] {
    if (room.state !== 'active' || room.kind !== 'design') return [];
    const ids = [...new Set(grants.map((g) => g.member_id).filter((id) => id !== null))];
    const out: PenpotWant[] = [];
    for (const memberId of ids) {
      const access = RoomAccess.of(
        room,
        grants.filter((g) => g.member_id === memberId),
      );
      const email = emails.get(memberId);
      if (access && email)
        out.push({ memberId, email: email.toLowerCase(), role: PenpotPlan.role(access) });
    }
    return out;
  }

  /** Moda 에이전트 (W3f-0): 연결돼 있으면 살아 있는 디자인 작업마다 editor. 회원 줄(penpot_members)은 없다 */
  static moda(room: Readonly<RoomRow>): PenpotWant | null {
    return room.state === 'active' && room.kind === 'design'
      ? { memberId: '', email: AgentLogins.MODA_EMAIL, role: 'editor' }
      : null;
  }

  /** 팀에서 뺄 사람: 있어야 할 주소(회원 · Moda)가 아니고 owner가 아닌 멤버 · 초대, 끝난 초대 */
  static extra(
    people: readonly PenpotPerson[],
    wanted: readonly PenpotWant[],
    moda: PenpotWant | null = null,
  ): PenpotPerson[] {
    const keep = new Set([...wanted, ...(moda ? [moda] : [])].map((w) => w.email));
    return people.filter(
      (p) => p.role !== 'owner' && (!keep.has(p.email) || (p.profileId === null && p.expired)),
    );
  }

  /** 이 회원이 팀에 이미 있으면 그 멤버, 살아 있는 초대면 그 초대 */
  static found(people: readonly PenpotPerson[], want: PenpotWant): PenpotPerson | null {
    return (
      people.find((p) => p.email === want.email && p.profileId !== null) ??
      people.find((p) => p.email === want.email && !p.expired) ??
      null
    );
  }
}
