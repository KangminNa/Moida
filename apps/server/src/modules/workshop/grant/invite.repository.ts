import { TableRepository } from '../../platform';
import { invites } from '../workshop.schema';
import type { InviteRow } from '../workshop.tables';
import { AccessToken } from './access-token.policy';
import { Invite } from './invite';

// workshop.invites ↔ Invite
export class InviteRepository extends TableRepository<InviteRow, Invite> {
  protected readonly table = invites;
  protected readonly noun = '초대';

  protected toEntity(row: InviteRow): Invite {
    return Invite.restore(row);
  }

  /** 링크의 토큰으로 (잠금) */
  byToken(token: string): Promise<Invite | null> {
    return this.findOne({ token_hash: AccessToken.hashOf(token) }, { lock: true });
  }
}
