import { BaseEntity, Conflict, RuleViolation, TableEntity } from '../../platform';
import type { RoomKeyNew, RoomKeyRevokedBy, RoomKeyRow } from '../workshop.tables';
import { RoomKeyView } from './room-key.view';

// 참여자의 AI 토큰 하나 (작업장 W3d, docs/작업장.md 14.4): 편집 권한 이상인 회원이 자기 AI를 작업 하나에 붙인다.
// 원문은 만든 응답에 한 번, 여기에는 해시만. 끊으면 다시 살리지 않는다 (새로 만든다). 지우지 않는다
export class RoomKey extends TableEntity<RoomKeyRow, RoomKeyNew> {
  static readonly LABEL_MAX = 40;
  /** 회원 × 작업마다 살아 있는 토큰 */
  static readonly LIVE_MAX = 3;
  static readonly DAYS = 90;

  static open(
    fields: { spaceId: string; roomId: string; memberId: string },
    label: string,
    tokenHash: string,
    requestId: string,
    live: number,
    now: Date,
  ): RoomKey {
    const name = label.trim();
    if (name.length < 1 || name.length > RoomKey.LABEL_MAX)
      throw new RuleViolation(`이름은 1~${RoomKey.LABEL_MAX}자예요`).because('room_key_label');
    if (live >= RoomKey.LIVE_MAX)
      throw new RuleViolation(
        `AI 연결은 작업마다 ${RoomKey.LIVE_MAX}개까지예요. 쓰지 않는 것을 끊어요`,
      ).because('room_key_max');
    const key = new RoomKey(
      {
        id: BaseEntity.newId(),
        space_id: fields.spaceId,
        room_id: fields.roomId,
        member_id: fields.memberId,
        label: name,
        token_hash: tokenHash,
        request_id: requestId,
        expires_at: new Date(now.getTime() + RoomKey.DAYS * 86_400_000),
        created_at: now,
      },
      true,
    );
    return key;
  }

  static restore(row: RoomKeyRow): RoomKey {
    return new RoomKey(row);
  }

  get roomId(): string {
    return this.row.room_id;
  }

  get memberId(): string {
    return this.row.member_id;
  }

  /** 끊기 (회원 본인 · 관리자). 이미 끊었으면 409 */
  revoke(by: RoomKeyRevokedBy, now: Date): void {
    if (this.row.revoked_at !== null) throw new Conflict('이미 끊은 연결이에요');
    this.put('revoked_at', now);
    this.put('revoked_by', by);
  }

  view(): RoomKeyView {
    return new RoomKeyView(this.row);
  }
}
