import { createHash, randomBytes } from 'node:crypto';
import { BaseEntity, Conflict, Gone, TableEntity } from '../../platform';
import type { InviteNew, InviteRow } from '../account.tables';
import { InviteCreatedView } from './member.view';

// 초대 링크 하나 (O5a 2026-12-23, docs/팀.md): 7일 안에 한 사람이 한 번 쓴다. 토큰 원문은 만든 순간에만 있고 DB에는 해시만
export class Invite extends TableEntity<InviteRow, InviteNew> {
  static readonly DAYS = 7;
  /** 열어 둔 초대의 한도 (만들고 잊은 링크가 쌓이지 않게) */
  static readonly OPEN_MAX = 10;

  private constructor(
    row: InviteRow | InviteNew,
    private readonly token: string | null,
  ) {
    super(row, token !== null);
  }

  static open(spaceId: string, userId: string, now: Date): Invite {
    const token = randomBytes(32).toString('base64url');
    const expires = new Date(now.getTime() + Invite.DAYS * 86_400_000);
    return new Invite(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        token_hash: Invite.hash(token),
        created_by: userId,
        expires_at: expires,
      },
      token,
    );
  }

  static restore(row: InviteRow): Invite {
    return new Invite(row, null);
  }

  static hash(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  get spaceId(): string {
    return this.row.space_id;
  }

  /** 끝난 초대면 410과 까닭 */
  static assertOpen(row: Pick<InviteRow, 'used_at' | 'cancelled_at' | 'expires_at'>, now: Date) {
    if (row.used_at) throw new Gone('이미 쓴 초대 링크예요').because('used');
    if (row.cancelled_at) throw new Gone('취소된 초대 링크예요').because('cancelled');
    if (row.expires_at.getTime() <= now.getTime())
      throw new Gone('기한이 지난 초대 링크예요. 새 링크를 받아 주세요').because('expired');
  }

  use(userId: string, now: Date): void {
    Invite.assertOpen(this.row as InviteRow, now);
    this.put('used_at', now);
    this.put('used_by', userId);
  }

  /** 취소. 두 번 눌러도 같다 */
  cancel(now: Date): void {
    if (this.row.used_at) throw new Conflict('이미 들어온 초대예요. 팀원에서 내보내 주세요');
    if (!this.row.cancelled_at) this.put('cancelled_at', now);
  }

  /** 만든 순간의 응답 (토큰은 이때 한 번) */
  view(): InviteCreatedView {
    return new InviteCreatedView(this.id, this.token ?? '', this.row.expires_at as Date);
  }
}
