import { TableRepository } from '../../platform';
import { joinLinks } from '../workshop.schema';
import type { JoinLinkRow } from '../workshop.tables';
import { AccessToken } from './access-token.policy';
import { JoinLink } from './join-link';

// workshop.join_links ↔ JoinLink
export class JoinLinkRepository extends TableRepository<JoinLinkRow, JoinLink> {
  protected readonly table = joinLinks;
  protected readonly noun = '참여 링크';

  protected toEntity(row: JoinLinkRow): JoinLink {
    return JoinLink.restore(row);
  }

  byToken(token: string): Promise<JoinLink | null> {
    return this.findOne({ token_hash: AccessToken.hashOf(token) });
  }

  /** 그 대상의 켜진 링크들 (새로 열 때 끈다) */
  live(target: { projectId: string | null; roomId: string | null }): Promise<JoinLink[]> {
    return this.find(
      { project_id: target.projectId, room_id: target.roomId, disabled_at: null },
      { lock: true },
    );
  }
}
