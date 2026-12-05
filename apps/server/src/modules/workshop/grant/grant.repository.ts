import { TableRepository } from '../../platform';
import { grants } from '../workshop.schema';
import type { GrantRow } from '../workshop.tables';
import { Grant } from './grant';

// workshop.grants ↔ Grant
export class GrantRepository extends TableRepository<GrantRow, Grant> {
  protected readonly table = grants;
  protected readonly noun = '참여';

  protected toEntity(row: GrantRow): Grant {
    return Grant.restore(row);
  }

  /** 한 대상(프로젝트 · 작업)의 참여 쓰기를 줄 세운다 (같은 주소 초대 · 같은 회원 참여가 겹치지 않게) */
  async lockTarget(target: { projectId: string | null; roomId: string | null }): Promise<void> {
    const key = `workshop.grants:${target.projectId ?? target.roomId}`;
    await this.sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
  }

  /** 이 회원의 살아 있는 참여(청함 · 참여 중)가 그 대상에 있는가 */
  async liveFor(
    memberId: string,
    target: { projectId: string | null; roomId: string | null },
  ): Promise<boolean> {
    const rows = await this.sql`
      SELECT 1 FROM workshop.grants
      WHERE member_id = ${memberId} AND state IN ('requested', 'active')
        AND coalesce(project_id, room_id) = ${target.projectId ?? target.roomId}`;
    return rows.length > 0;
  }

  /** 그 대상에 이 주소로 보낸 받지 않은 초대가 있는가 */
  async invitedEmail(
    target: { projectId: string | null; roomId: string | null },
    emailKey: string,
    now: Date,
  ): Promise<boolean> {
    const rows = await this.sql`
      SELECT 1 FROM workshop.invites i JOIN workshop.grants g ON g.id = i.grant_id
      WHERE g.state = 'invited' AND i.used_at IS NULL AND i.expires_at > ${now}
        AND i.email_key = ${emailKey} AND coalesce(g.project_id, g.room_id) = ${target.projectId ?? target.roomId}`;
    return rows.length > 0;
  }
}
