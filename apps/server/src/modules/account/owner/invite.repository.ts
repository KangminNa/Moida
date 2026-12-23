import { Rule, TableRepository } from '../../platform';
import { invites } from '../account.schema';
import type { InviteRow } from '../account.tables';
import { Invite } from './invite';

// account.invites ↔ Invite
export class InviteRepository extends TableRepository<InviteRow, Invite> {
  protected readonly table = invites;
  protected readonly noun = '초대';

  protected toEntity(row: InviteRow): Invite {
    return Invite.restore(row);
  }

  /** 토큰으로 잠근다 (두 사람이 동시에 들어와도 한 번만) */
  lockByToken(token: string): Promise<Invite | null> {
    return this.findOne({ token_hash: Invite.hash(token) }, { lock: true });
  }

  /** 아직 쓸 수 있는 초대 수 */
  async openCount(spaceId: string, now: Date): Promise<number> {
    const open = { space_id: spaceId, used_at: null, cancelled_at: null };
    return (await this.find({ ...open, expires_at: Rule.after(now) })).length;
  }

  /** 초대를 만든 적이 있는가 (첫 초대인지) */
  async any(spaceId: string): Promise<boolean> {
    return this.exists(invites, { space_id: spaceId });
  }
}
