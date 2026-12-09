import { AgentLogins } from '../../platform';
import type { PenpotMemberRole, RoomRow } from '../workshop.tables';
import type { PenpotPerson } from './penpot.gateway';

/** Penpot 팀에 있어야 할 사람 하나 (지금은 Moda 에이전트뿐) */
export interface PenpotWant {
  readonly email: string;
  readonly role: PenpotMemberRole;
}

// 맞추기 계획 (docs/작업장.md 13.7 · 20장): 사람은 관리자가 Penpot 사람 칸에서 초대 · 역할 · 빼기를 하고,
// 서버가 맞추는 것은 Moda 에이전트의 자리뿐이다. 서버는 팀에서 아무도 빼지 않는다 (2026-12-09)
export class PenpotPlan {
  /** Moda 에이전트 (W3f-0): 연결돼 있으면 살아 있는 디자인 작업마다 editor */
  static moda(room: Readonly<RoomRow>): PenpotWant | null {
    return room.state === 'active' && room.kind === 'design'
      ? { email: AgentLogins.MODA_EMAIL, role: 'editor' }
      : null;
  }

  /** 이 사람이 팀에 이미 있으면 그 멤버, 살아 있는 초대면 그 초대 */
  static found(people: readonly PenpotPerson[], want: PenpotWant): PenpotPerson | null {
    return (
      people.find((p) => p.email === want.email && p.profileId !== null) ??
      people.find((p) => p.email === want.email && !p.expired) ??
      null
    );
  }
}
