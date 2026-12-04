import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, Database, NotFound, ReaderActor } from '../../platform';
import { ReaderMeView } from '../query/search.view';
import { QuotaQuery } from '../quota/quota.query';
import { readers } from '../search.schema';
import type { ReaderRow } from '../search.tables';
import { ReadersAdminView } from './reader.view';
import { ReaderSession } from './reader-session';

// 가입한 사람 읽기 (docs/검색.md 13b): 쿠키 → 요청자(가드), 내 정보(본인), 가입 보기(관리자)
@Injectable()
export class ReaderQuery extends BaseQuery {
  private static readonly RECENT = 50;

  constructor(
    db: Database,
    private readonly quota: QuotaQuery,
  ) {
    super(db);
  }

  /** 쿠키의 로그인 → 요청자. 끝났거나 · 탈퇴했거나 · 다른 공간이면 null (방문자로 둔다) */
  async actorFor(token: string, spaceId: string): Promise<ReaderActor | null> {
    const [row] = await this.sql<Pick<ReaderRow, 'id' | 'space_id'>[]>`
      SELECT r.id, r.space_id FROM search.reader_sessions s
      JOIN search.readers r ON r.id = s.reader_id
      WHERE s.token_hash = ${ReaderSession.hash(token)} AND s.ended_at IS NULL
        AND s.expires_at > ${new Date()} AND r.left_at IS NULL AND r.space_id = ${spaceId}`;
    return row ? new ReaderActor(row.space_id, row.id) : null;
  }

  /** 내 정보: 주소 · 가입한 때 · 남은 횟수 */
  async me(actor: Actor): Promise<ReaderMeView> {
    const me = ReaderActor.require(actor);
    const row = await this.row(readers, { space_id: me.readerSpaceId, id: me.id, left_at: null });
    if (!row) throw new NotFound('가입 정보를 찾을 수 없어요');
    return new ReaderMeView(row, await this.quota.left(actor));
  }

  /** 가입 보기 (관리자만): 가입 수 · 탈퇴 수 · 최근 50명과 쓴 횟수 */
  async admin(actor: Actor): Promise<ReadersAdminView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const [sum] = await this.sql<{ total: number; left: number }[]>`
      SELECT count(*) FILTER (WHERE left_at IS NULL)::int AS total,
             count(*) FILTER (WHERE left_at IS NOT NULL)::int AS left
      FROM search.readers WHERE space_id = ${spaceId}`;
    const recent = await this.sql<
      (Pick<ReaderRow, 'id' | 'email' | 'created_at'> & { uses: number })[]
    >`
      SELECT r.id, r.email, r.created_at,
        (SELECT count(*)::int FROM search.uses u WHERE u.reader_id = r.id) AS uses
      FROM search.readers r
      WHERE r.space_id = ${spaceId} AND r.left_at IS NULL
      ORDER BY r.created_at DESC LIMIT ${ReaderQuery.RECENT}`;
    return new ReadersAdminView(sum?.total ?? 0, sum?.left ?? 0, recent);
  }
}
