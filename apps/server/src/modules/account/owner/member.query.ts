import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, Conflict, NotFound, Rule, type TeamPerson } from '../../platform';
import { invites } from '../account.schema';
import type { InviteRow } from '../account.tables';
import { Invite } from './invite';
import { InviteListView, JoinView, MemberListView, type MemberRow } from './member.view';

// 팀원 읽기 (O5a 2026-12-23, docs/팀.md): 팀원 목록(로그인한 사람), 초대 목록(관리자), 초대 링크가 가리키는 팀(누구나)
@Injectable()
export class MemberQuery extends BaseQuery {
  async list(actor: Actor): Promise<MemberListView> {
    actor.assertPerson();
    const rows = await this.sql<MemberRow[]>`
      SELECT u.id, u.login, u.display_name, m.role, m.created_at, m.ended_at
      FROM account.space_members m JOIN account.users u ON u.id = m.user_id
      WHERE m.space_id = ${actor.requireSpace()}
      ORDER BY m.role <> 'owner', m.ended_at IS NOT NULL, m.created_at`;
    return new MemberListView(rows, actor.id, actor.canManage());
  }

  async invites(actor: Actor): Promise<InviteListView> {
    actor.assertOwner();
    const space = { space_id: actor.requireSpace() };
    const open = { used_at: null, cancelled_at: null, expires_at: Rule.after(new Date()) };
    const rows = await this.rows(invites, { ...space, ...open }, { order: ['created_at desc'] });
    return new InviteListView(rows, !(await this.exists(invites, space)));
  }

  /** 초대 링크를 연 사람에게 보일 것. 없으면 404, 끝났으면 410, 이미 로그인했으면 409 */
  async join(actor: Actor, token: string): Promise<JoinView> {
    if (actor.kind !== 'visitor')
      throw new Conflict('이미 로그인했어요. 다른 사람에게 온 링크예요').because('logged_in');
    const [row] = await this.sql<(InviteRow & { team: string; inviter: string })[]>`
      SELECT i.*, s.name AS team, coalesce(u.display_name, split_part(u.login, '@', 1)) AS inviter
      FROM account.invites i
      JOIN account.spaces s ON s.id = i.space_id
      JOIN account.users u ON u.id = i.created_by
      WHERE i.token_hash = ${Invite.hash(token)}`;
    if (!row) throw new NotFound('없는 초대 링크예요');
    Invite.assertOpen(row, new Date());
    return new JoinView(row.team, row.inviter, row.expires_at);
  }

  /** 세션에 붙일 이름 (platform TeamPeople, A1): 공간의 사람 모두, 들어온 차례로. 메일은 싣지 않는다 */
  async people(actor: Actor): Promise<TeamPerson[]> {
    return this.sql<TeamPerson[]>`
      SELECT CASE WHEN m.role = 'owner' THEN NULL ELSE u.id END AS "ownerId",
             coalesce(u.display_name, split_part(u.login, '@', 1)) AS name,
             m.ended_at IS NOT NULL AS left
      FROM account.space_members m JOIN account.users u ON u.id = m.user_id
      WHERE m.space_id = ${actor.requireSpace()}
      ORDER BY m.role <> 'owner', m.created_at, m.user_id`;
  }

  /** 아직 팀에 있는 팀원인가 (Guard가 팀원의 일 토큰마다 묻는다: 내보내면 돌던 일도 바로 닫힌다) */
  async live(userId: string): Promise<boolean> {
    const [row] = await this.sql`
      SELECT 1 FROM account.space_members WHERE user_id = ${userId} AND ended_at IS NULL`;
    return row !== undefined;
  }
}
