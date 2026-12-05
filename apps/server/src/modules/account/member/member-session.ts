import { createHash, randomBytes } from 'node:crypto';
import { BaseEntity, TableEntity } from '../../platform';
import type { MemberSessionNew, MemberSessionRow } from '../account.tables';

// 회원의 로그인 한 번 (account.member_sessions, docs/작업장.md 12.1). 기본 도메인의 moida_member 쿠키다 (2026-12-05 전에는 search의 moida_reader).
// 관리자 로그인(moida_session)과 쿠키 · 표가 따로다. 토큰 원문은 만든 순간에만 메모리에, DB에는 sha256만
export class MemberSession extends TableEntity<MemberSessionRow, MemberSessionNew> {
  static readonly COOKIE = 'moida_member';
  /** 로그인 유지: 마지막으로 쓴 날부터 30일 */
  static readonly DAYS = 30;
  /** 쿠키는 브라우저가 지키는 가장 긴 기간, 살아 있는지는 서버의 expires_at이 정한다 */
  static readonly COOKIE_SECONDS = 400 * 86_400;
  /** 끝나는 날은 이 간격에 한 번만 미룬다 */
  static readonly SEEN_MS = 5 * 60_000;

  private constructor(
    row: MemberSessionRow | MemberSessionNew,
    /** 만든 순간에만 있는 원문 (쿠키로 한 번 나간다) */
    readonly token: string | null,
  ) {
    super(row, token !== null);
  }

  static start(memberId: string, now: Date): MemberSession {
    const token = randomBytes(32).toString('base64url');
    return new MemberSession(
      {
        id: BaseEntity.newId(),
        member_id: memberId,
        token_hash: MemberSession.hash(token),
        expires_at: MemberSession.expiresFrom(now),
        ended_at: null,
        created_at: now,
      },
      token,
    );
  }

  static hash(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  /** 이때 썼다면 끝나는 때 */
  static expiresFrom(now: Date): Date {
    return new Date(now.getTime() + MemberSession.DAYS * 86_400_000);
  }
}
