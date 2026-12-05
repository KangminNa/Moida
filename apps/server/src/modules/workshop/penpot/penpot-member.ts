import { BaseEntity, SealedSecret, type SecretBox, TableEntity } from '../../platform';
import type { PenpotMemberNew, PenpotMemberRole, PenpotMemberRow } from '../workshop.tables';

// 회원 한 사람의 Penpot 맞추기 상태 (workshop.penpot_members, docs/작업장.md 13.7): 작업과 회원마다 한 줄.
// 반영한 역할 · 팀에 들어왔는지 · 초대 토큰(서버 키로 잠금) · 마지막 실패. 참여가 끝나면 줄을 지운다 (상태일 뿐 기록이 아니다)
export class PenpotMember extends TableEntity<PenpotMemberRow, PenpotMemberNew> {
  static open(spaceId: string, roomId: string, memberId: string, now: Date): PenpotMember {
    return new PenpotMember(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        room_id: roomId,
        member_id: memberId,
        joined: false,
        updated_at: now,
      },
      true,
    );
  }

  static restore(row: PenpotMemberRow): PenpotMember {
    return new PenpotMember(row);
  }

  get memberId(): string {
    return this.row.member_id;
  }

  get joined(): boolean {
    return this.row.joined;
  }

  get error(): string | null {
    return this.row.error;
  }

  private get sealed(): SealedSecret | null {
    const r = this.row;
    return r.invite_ciphertext && r.invite_nonce
      ? new SealedSecret(r.invite_ciphertext, r.invite_nonce)
      : null;
  }

  /** 받지 않은 초대의 토큰 (없으면 null) */
  inviteToken(box: SecretBox): string | null {
    const sealed = this.sealed;
    return sealed ? box.open(sealed) : null;
  }

  /** 맞춘 결과. 팀에 들어왔으면 초대 토큰은 지운다. invite가 undefined면 토큰은 그대로 */
  synced(
    role: PenpotMemberRole,
    joined: boolean,
    invite: SealedSecret | undefined,
    now: Date,
  ): void {
    this.put('role', role);
    this.put('joined', joined);
    if (joined || invite !== undefined) {
      this.put('invite_ciphertext', joined ? null : (invite?.ciphertext ?? null));
      this.put('invite_nonce', joined ? null : (invite?.nonce ?? null));
    }
    this.put('error', null);
    this.put('updated_at', now);
  }

  failed(error: string, now: Date): void {
    this.put('error', error.slice(0, 500));
    this.put('updated_at', now);
  }

  reseal(box: SecretBox): boolean {
    const sealed = this.sealed;
    const next = sealed ? box.reseal(sealed) : null;
    if (!next) return false;
    this.put('invite_ciphertext', next.ciphertext);
    this.put('invite_nonce', next.nonce);
    return true;
  }
}
