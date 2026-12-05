import { TableRepository } from '../../platform';
import { members } from '../account.schema';
import type { MemberRow } from '../account.tables';
import { Member } from './member';
import { MemberSession } from './member-session';

// account.members ↔ Member. 로그인(member_sessions)은 회원과 함께 바뀌는 칸이라 여기서 쓴다 (넣기 · 끝내기 · 미루기)
export class MemberRepository extends TableRepository<MemberRow, Member> {
  protected readonly table = members;
  protected readonly noun = '회원';

  protected toEntity(row: MemberRow): Member {
    return Member.restore(row);
  }

  /** 탈퇴하지 않은, 이 주소의 회원 */
  byEmail(spaceId: string, email: string): Promise<Member | null> {
    return this.findOne({
      space_id: spaceId,
      email_key: email.trim().toLowerCase(),
      left_at: null,
    });
  }

  /** 같은 주소의 가입이 동시에 와도 한 줄만 (줄이 없을 수 있는 자리라 advisory 잠금) */
  async lockEmail(spaceId: string, email: string): Promise<void> {
    await this
      .sql`SELECT pg_advisory_xact_lock(hashtextextended(${`account.members:${spaceId}:${email}`}, 0))`;
  }

  /** 새 로그인 */
  async startSession(session: MemberSession): Promise<void> {
    await this.sql`INSERT INTO account.member_sessions ${this.sql(session.unsaved as never)}`;
  }

  /** 로그아웃: 그 토큰의 로그인만 */
  async endSession(token: string, now: Date): Promise<void> {
    await this.sql`
      UPDATE account.member_sessions SET ended_at = ${now}
      WHERE token_hash = ${MemberSession.hash(token)} AND ended_at IS NULL`;
  }

  /** 탈퇴: 그 사람의 모든 로그인 */
  async endAll(memberId: string, now: Date): Promise<void> {
    await this.sql`
      UPDATE account.member_sessions SET ended_at = ${now}
      WHERE member_id = ${memberId} AND ended_at IS NULL`;
  }

  /** 쓸 때마다 끝나는 날을 미룬다 (SEEN_MS에 한 번) */
  async seen(token: string, now: Date): Promise<void> {
    const due = new Date(MemberSession.expiresFrom(now).getTime() - MemberSession.SEEN_MS);
    await this.sql`
      UPDATE account.member_sessions SET expires_at = ${MemberSession.expiresFrom(now)}
      WHERE token_hash = ${MemberSession.hash(token)} AND ended_at IS NULL
        AND expires_at > ${now} AND expires_at < ${due}`;
  }
}
