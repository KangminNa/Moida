import { BaseEntity, RuleViolation, TableEntity, ValueList } from '../../platform';
import { JoinLinkOpenedView } from '../room/room.view';
import { GRANT_ROLE, type JoinLinkNew, type JoinLinkRow } from '../workshop.tables';
import { AccessToken } from './access-token.policy';
import type { GrantTarget } from './grant-target';

// 참여 링크 (workshop.join_links, docs/작업장.md 12.3): 주인이 나눈 링크로 회원이 참여를 청한다 (주인 승인 뒤 active).
// 대상마다 살아 있는 것 하나: 새로 열면 앞의 것을 끈다 (Service가). 30일
export class JoinLink extends TableEntity<JoinLinkRow, JoinLinkNew> {
  static readonly DAYS = 30;

  private constructor(
    row: JoinLinkRow | JoinLinkNew,
    /** 만든 순간에만 있는 원문 (응답으로 한 번 나간다) */
    readonly token: string | null,
  ) {
    super(row, token !== null);
  }

  static open(spaceId: string, target: GrantTarget, role: string, now: Date): JoinLink {
    if (!ValueList.has(GRANT_ROLE, role))
      throw new RuleViolation(`권한은 ${GRANT_ROLE.join(' · ')} 중 하나예요`).because('grant_role');
    const made = AccessToken.make();
    return new JoinLink(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        project_id: target.projectId,
        room_id: target.roomId,
        role,
        token_hash: made.hash,
        expires_at: new Date(now.getTime() + JoinLink.DAYS * 86_400_000),
        disabled_at: null,
        created_at: now,
      },
      made.token,
    );
  }

  static restore(row: JoinLinkRow): JoinLink {
    return new JoinLink(row, null);
  }

  get spaceId(): string {
    return this.row.space_id;
  }

  get role(): string {
    return this.row.role;
  }

  get target(): { projectId: string | null; roomId: string | null } {
    return { projectId: this.row.project_id, roomId: this.row.room_id };
  }

  get expiresAt(): Date {
    return this.row.expires_at;
  }

  usable(now: Date): boolean {
    return this.row.disabled_at === null && this.row.expires_at > now;
  }

  /** 연 순간의 응답 (링크는 부른 쪽이 원문으로 만든다) */
  opened(link: string): JoinLinkOpenedView {
    return new JoinLinkOpenedView(this.row, link);
  }

  /** 끄기. 이미 꺼졌으면 그대로 */
  disable(now: Date): void {
    if (this.row.disabled_at === null) this.put('disabled_at', now);
  }
}
