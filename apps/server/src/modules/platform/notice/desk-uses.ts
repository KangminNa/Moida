import type { Sql } from '../base/database';
import { Outbox } from '../base/outbox';
import type { DeskUseRow } from '../platform.tables';
import type { DeskUse } from './desk-use.policy';
import { Notices } from './notices';

// 관리자의 컴퓨터를 마지막으로 쓴 때를 부르는 쪽의 트랜잭션에서 적고 읽는다 (Notices와 같은 자리).
// 허브가 쓰는 중 · 아님이 바뀔 때만 적고, 에이전트 프로세스의 NoticePushService가 읽어 휴대폰 알림을 미룬다.
export class DeskUses {
  constructor(private readonly tx: Sql) {}

  async note(spaceId: string, place: string, use: DeskUse): Promise<void> {
    await this.tx`
      INSERT INTO platform.desk_uses (place, space_id, used_at, in_use, updated_at)
      VALUES (${place}, ${spaceId}, ${use.at}, ${use.using}, now())
      ON CONFLICT (place) DO UPDATE SET space_id = EXCLUDED.space_id, used_at = EXCLUDED.used_at,
        in_use = EXCLUDED.in_use, updated_at = EXCLUDED.updated_at`;
    if (!use.using) await new Outbox(this.tx).wake(Notices.PUSH_JOB);
  }

  async of(spaceId: string): Promise<DeskUse[]> {
    const rows = await this.tx<Pick<DeskUseRow, 'used_at' | 'in_use'>[]>`
      SELECT used_at, in_use FROM platform.desk_uses WHERE space_id = ${spaceId}`;
    return rows.map((r) => ({ at: r.used_at, using: r.in_use }));
  }

  /**
   * 서버가 before에 다시 떴다. 갑자기 꺼지면 "쓰는 중"으로 남아 휴대폰 알림이 계속 막히므로 지금까지 쓴 것으로 돌린다.
   * 그 뒤에 다시 붙은 앱이 적은 것은 둔다
   */
  async restarted(before: Date): Promise<void> {
    const rows = await this.tx`
      UPDATE platform.desk_uses SET in_use = false, used_at = now(), updated_at = now()
      WHERE in_use AND updated_at < ${before} RETURNING place`;
    if (rows.length > 0) await new Outbox(this.tx).wake(Notices.PUSH_JOB);
  }
}
