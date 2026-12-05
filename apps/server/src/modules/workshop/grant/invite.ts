import { BaseEntity, TableEntity } from '../../platform';
import type { InviteNew, InviteRow } from '../workshop.tables';
import { AccessToken } from './access-token.policy';

// 초대 (workshop.invites, docs/작업장.md 12.3): 주인이 메일로 보낸 한 번 쓰는 링크. 7일.
// 받는 회원의 주소가 초대한 주소와 같아야 한다 (다른 사람이 링크를 얻어도 받지 못한다). 받으면 주소를 지운다
export class Invite extends TableEntity<InviteRow, InviteNew> {
  static readonly DAYS = 7;

  private constructor(
    row: InviteRow | InviteNew,
    /** 만든 순간에만 있는 원문 (링크로 한 번 나간다) */
    readonly token: string | null,
  ) {
    super(row, token !== null);
  }

  /** email은 입력이 EmailAddress.clean으로 다듬은 주소 (소문자) */
  static open(spaceId: string, grantId: string, email: string, now: Date): Invite {
    const made = AccessToken.make();
    const address = email;
    return new Invite(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        grant_id: grantId,
        email: address,
        email_key: address,
        token_hash: made.hash,
        expires_at: new Date(now.getTime() + Invite.DAYS * 86_400_000),
        used_at: null,
        created_at: now,
      },
      made.token,
    );
  }

  static restore(row: InviteRow): Invite {
    return new Invite(row, null);
  }

  get grantId(): string {
    return this.row.grant_id;
  }

  /** 아직 쓸 수 있고, 이 주소로 보낸 초대인가 */
  usableBy(email: string, now: Date): boolean {
    return (
      this.row.used_at === null &&
      this.row.expires_at > now &&
      this.row.email_key === email.trim().toLowerCase()
    );
  }

  /** 받았다: 주소를 지운다 */
  use(now: Date): void {
    this.put('used_at', now);
    this.put('email', null);
    this.put('email_key', null);
  }
}
