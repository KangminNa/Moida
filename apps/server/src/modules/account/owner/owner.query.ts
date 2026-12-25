import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, MemberActor, OwnerActor, Unauthenticated } from '../../platform';
import { users } from '../account.schema';
import type { SpaceMemberRow, WebSessionRow } from '../account.tables';
import { WebSession } from './owner';
import { OwnerView, WebSessionListView } from './owner.view';

// 주인 읽기: 로그인 쿠키 → 요청자(Guard), 로그인한 사람 정보, 끝나지 않은 로그인들(보안 화면).
@Injectable()
export class OwnerQuery extends BaseQuery {
  /** Guard가 부른다: 끝나지 않은 로그인이면 관리자나 팀원, 아니면 null. 내보낸 팀원 · 끊은 기기로 연 로그인이면 null */
  async actorFor(token: string): Promise<OwnerActor | MemberActor | null> {
    const [row] = await this.sql<SpaceMemberRow[]>`
      SELECT m.* FROM account.web_sessions w
      JOIN account.space_members m ON m.user_id = w.user_id AND m.ended_at IS NULL
      WHERE w.token_hash = ${WebSession.hash(token)} AND w.revoked_at IS NULL AND w.expires_at > now()
        AND ${this.deviceLive}`;
    if (!row) return null;
    return row.role === 'owner'
      ? new OwnerActor(row.space_id, row.user_id)
      : new MemberActor(row.space_id, row.user_id);
  }

  async me(actor: Actor): Promise<OwnerView> {
    if ((actor.kind !== 'owner' && actor.kind !== 'member') || !actor.id)
      throw new Unauthenticated('로그인해 주세요');
    const row = await this.row(
      users,
      { id: actor.id },
      { columns: ['id', 'login', 'display_name', 'version'] },
    );
    if (!row) throw new Unauthenticated('로그인해 주세요');
    return new OwnerView(row, actor.kind === 'owner' ? 'owner' : 'editor');
  }

  /** 기기로 연 로그인은 그 기기가 살아 있을 때만 (어느 길로 끊었든 바로 통하지 않게 읽을 때 본다) */
  private get deviceLive() {
    return this.sql`(w.device_id IS NULL OR EXISTS (
      SELECT 1 FROM account.devices d WHERE d.id = w.device_id AND d.revoked_at IS NULL))`;
  }

  /** 끝나지 않은 로그인들 (최근부터)과 보안 설정 값. token: 이 브라우저의 로그인 쿠키 (지금 로그인 표시) */
  async sessions(actor: Actor, token: string | null): Promise<WebSessionListView> {
    actor.assertPerson();
    const rows = await this.sql<WebSessionRow[]>`
      SELECT w.* FROM account.web_sessions w
      WHERE w.user_id = ${actor.id} AND w.revoked_at IS NULL AND w.expires_at > now()
        AND ${this.deviceLive}
      ORDER BY w.created_at DESC`;
    return new WebSessionListView(rows, token ? WebSession.hash(token) : null, {
      sessionDays: WebSession.DAYS,
      triesPerLogin: WebSession.TRIES_PER_LOGIN,
      triesPerPlace: WebSession.TRIES_PER_PLACE,
      windowSeconds: WebSession.TRY_WINDOW_MS / 1000,
    });
  }
}
