import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseQuery,
  MemberActor,
  type MemberProfile,
  NotFound,
  type Sql,
} from '../../platform';
import { members } from '../account.schema';
import type { MemberRow } from '../account.tables';
import { MembersAdminView, MemberView } from './member.view';
import { MemberSession } from './member-session';

// 회원 읽기 (docs/작업장.md 12.1): 쿠키 → 요청자(ActorGuard), 내 정보(본인), 가입 보기(관리자),
// 다른 모듈에 주는 메일 주소(platform MemberDirectory, search의 구독 메일 보내기)
@Injectable()
export class MemberQuery extends BaseQuery {
  private static readonly RECENT = 50;

  /** 쿠키의 로그인 → 요청자. 끝났거나 · 탈퇴했거나 · 다른 공간이면 null (방문자로 둔다) */
  async actorFor(token: string, spaceId: string): Promise<MemberActor | null> {
    const [row] = await this.sql<Pick<MemberRow, 'id' | 'space_id'>[]>`
      SELECT m.id, m.space_id FROM account.member_sessions s
      JOIN account.members m ON m.id = s.member_id
      WHERE s.token_hash = ${MemberSession.hash(token)} AND s.ended_at IS NULL
        AND s.expires_at > ${new Date()} AND m.left_at IS NULL AND m.space_id = ${spaceId}`;
    return row ? new MemberActor(row.space_id, row.id) : null;
  }

  /** 내 정보: 주소 · 가입한 때 */
  async me(actor: Actor): Promise<MemberView> {
    const me = MemberActor.require(actor);
    const row = await this.row(members, { space_id: me.memberSpaceId, id: me.id, left_at: null });
    if (!row) throw new NotFound('회원 정보를 찾을 수 없어요');
    return new MemberView(row);
  }

  /** 가입 보기 (관리자만): 가입 수 · 탈퇴 수 · 최근 50명 */
  async admin(actor: Actor): Promise<MembersAdminView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const [sum] = await this.sql<{ total: number; left: number }[]>`
      SELECT count(*) FILTER (WHERE left_at IS NULL)::int AS total,
             count(*) FILTER (WHERE left_at IS NOT NULL)::int AS left
      FROM account.members WHERE space_id = ${spaceId}`;
    const recent = await this.sql<Pick<MemberRow, 'id' | 'email' | 'created_at'>[]>`
      SELECT id, email, created_at FROM account.members
      WHERE space_id = ${spaceId} AND left_at IS NULL
      ORDER BY created_at DESC LIMIT ${MemberQuery.RECENT}`;
    return new MembersAdminView(sum?.total ?? 0, sum?.left ?? 0, recent);
  }

  /** 탈퇴하지 않은 회원의 주소 · 가입한 때 (platform MemberDirectory로만, 부르는 쪽의 트랜잭션). 주소를 화면 · AI에 싣지 않는다 */
  static async profiles(sql: Sql, ids: readonly string[]): Promise<Map<string, MemberProfile>> {
    if (ids.length === 0) return new Map();
    const rows = await sql<Pick<MemberRow, 'id' | 'email' | 'created_at'>[]>`
      SELECT id, email, created_at FROM account.members
      WHERE id = ANY(${ids as string[]}::uuid[]) AND left_at IS NULL`;
    return new Map(
      rows.flatMap((r) =>
        r.email ? [[r.id, { email: r.email, joinedAt: r.created_at }] as const] : [],
      ),
    );
  }
}
