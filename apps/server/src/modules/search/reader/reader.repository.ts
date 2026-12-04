import { TableRepository } from '../../platform';
import { readers } from '../search.schema';
import type { ReaderRow } from '../search.tables';
import { Reader } from './reader';
import { ReaderSession } from './reader-session';

// search.readers ↔ Reader. 로그인(reader_sessions)은 가입한 사람과 함께 바뀌는 칸이라 여기서 쓴다 (넣기 · 끝내기 · 미루기)
export class ReaderRepository extends TableRepository<ReaderRow, Reader> {
  protected readonly table = readers;
  protected readonly noun = '가입한 사람';

  protected toEntity(row: ReaderRow): Reader {
    return Reader.restore(row);
  }

  /** 탈퇴하지 않은, 이 주소의 가입한 사람 */
  byEmail(spaceId: string, email: string): Promise<Reader | null> {
    return this.findOne({
      space_id: spaceId,
      email_key: email.trim().toLowerCase(),
      left_at: null,
    });
  }

  /** 같은 주소의 가입이 동시에 와도 한 줄만 (줄이 없을 수 있는 자리라 advisory 잠금) */
  async lockEmail(spaceId: string, email: string): Promise<void> {
    await this
      .sql`SELECT pg_advisory_xact_lock(hashtextextended(${`search.readers:${spaceId}:${email}`}, 0))`;
  }

  /** 새 로그인 */
  async startSession(session: ReaderSession): Promise<void> {
    await this.sql`INSERT INTO search.reader_sessions ${this.sql(session.unsaved as never)}`;
  }

  /** 로그아웃: 그 토큰의 로그인만 */
  async endSession(token: string, now: Date): Promise<void> {
    await this.sql`
      UPDATE search.reader_sessions SET ended_at = ${now}
      WHERE token_hash = ${ReaderSession.hash(token)} AND ended_at IS NULL`;
  }

  /** 탈퇴: 그 사람의 모든 로그인 */
  async endAll(readerId: string, now: Date): Promise<void> {
    await this.sql`
      UPDATE search.reader_sessions SET ended_at = ${now}
      WHERE reader_id = ${readerId} AND ended_at IS NULL`;
  }

  /** 쓸 때마다 끝나는 날을 미룬다 (SEEN_MS에 한 번) */
  async seen(token: string, now: Date): Promise<void> {
    const due = new Date(ReaderSession.expiresFrom(now).getTime() - ReaderSession.SEEN_MS);
    await this.sql`
      UPDATE search.reader_sessions SET expires_at = ${ReaderSession.expiresFrom(now)}
      WHERE token_hash = ${ReaderSession.hash(token)} AND ended_at IS NULL
        AND expires_at > ${now} AND expires_at < ${due}`;
  }
}
