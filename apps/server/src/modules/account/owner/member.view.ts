import type { InviteRow, SpaceMemberRow, UserRow } from '../account.tables';

// 팀원의 읽기 모양 (O5a, docs/팀.md). 웹이 `import type`으로 가져온다

export type MemberRow = Pick<UserRow, 'id' | 'login' | 'display_name'> &
  Pick<SpaceMemberRow, 'role' | 'created_at' | 'ended_at'>;

/** 팀원들 (관리자부터, 내보낸 사람도: 남긴 세션의 이름이 보이게). 메일은 관리자에게만 */
export class MemberListView {
  constructor(
    private readonly rows: readonly Readonly<MemberRow>[],
    private readonly me: string | null,
    private readonly showLogin: boolean,
  ) {}

  toJSON() {
    return {
      members: this.rows.map((r) => ({
        id: r.id,
        name: r.display_name ?? r.login.split('@')[0] ?? r.login,
        login: this.showLogin ? r.login : null,
        role: r.role === 'owner' ? ('admin' as const) : ('member' as const),
        me: r.id === this.me,
        joinedAt: r.created_at.toISOString(),
        /** 내보낸 때. 아니면 null */
        endedAt: r.ended_at?.toISOString() ?? null,
      })),
    };
  }
}

/** 아직 쓰지 않은 초대들. 링크는 만든 순간에만 보인다 */
export class InviteListView {
  constructor(
    private readonly rows: readonly Readonly<InviteRow>[],
    /** 처음 초대하는 것인가: 지금까지의 세션이 팀에게 보인다는 확인을 먼저 받는다 */
    private readonly first: boolean,
  ) {}

  toJSON() {
    return {
      first: this.first,
      invites: this.rows.map((r) => ({
        id: r.id,
        createdAt: r.created_at.toISOString(),
        expiresAt: r.expires_at.toISOString(),
      })),
    };
  }
}

/** 새 초대. 토큰은 이 응답에 한 번만 실린다 (웹이 /join/<토큰> 링크로 보인다) */
export class InviteCreatedView {
  constructor(
    private readonly id: string,
    private readonly token: string,
    private readonly expiresAt: Date,
  ) {}

  toJSON() {
    return { id: this.id, token: this.token, expiresAt: this.expiresAt.toISOString() };
  }
}

/** 초대받은 사람이 가입 전에 보는 것 */
export class JoinView {
  constructor(
    private readonly team: string,
    private readonly inviter: string,
    private readonly expiresAt: Date,
  ) {}

  toJSON() {
    return { team: this.team, inviter: this.inviter, expiresAt: this.expiresAt.toISOString() };
  }
}

/** 초대를 취소했거나 팀원을 내보냈다 */
export class MemberDoneView {
  toJSON() {
    return { done: true };
  }
}
