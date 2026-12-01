import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseQuery,
  Database,
  Lookups,
  MemberActor,
  OwnerActor,
  SecretBox,
  SystemActor,
} from '../../platform';
import type { SharedPlace } from '../account/account.input';
import { AccountSession } from '../account/account-session';
import { accounts, members } from '../community.schema';
import { Member } from './member';
import type { MemberPlace } from './member.input';
import { AccountSelfView, MemberMeView, MemberSelfView } from './member.view';
import { MemberCsrf } from './member-csrf.policy';

// 회원 읽기 (스토어 3-1, 스토어 계정 2026-11-26): 이 브라우저가 누구인지(계정과 이 앱의 회원), 그리고 회원 쿠키 → 요청자(MemberGuard).
// 모두 앱 도메인의 회원을 받는 공개 앱에서만 (blog가 Lookups 'member-app'으로 알려 준다: 커뮤니티 앱과 선언서에 members를 적은 앱, 스토어 12.3). 아니면 없는 주소와 같다
@Injectable()
export class MemberQuery extends BaseQuery {
  private readonly csrf: MemberCsrf;

  constructor(
    db: Database,
    box: SecretBox,
    private readonly lookups: Lookups,
  ) {
    super(db);
    this.csrf = new MemberCsrf(box);
  }

  /**
   * 회원 쿠키의 요청자 (MemberGuard가 부른다): 그 앱 도메인에 열린 끝나지 않은 세션의 계정 (탈퇴 · 정지가 아닌),
   * 그 계정이 이 앱에 참여했으면 그 회원까지. 아니면 null.
   * shared: 공통 앱 도메인으로 온 요청 (2026-11-27). 그 도메인의 앱들은 회원 쿠키 하나를 함께 쓰므로 어느 앱에서 연 세션이든
   * 이 앱의 로그인으로 친다 (로그인 한 번으로 모든 앱). 쿠키는 그 도메인에만 실려 다른 도메인 앱의 세션이 섞이지 않는다
   */
  async actorFor(token: string, appId: string, shared = false): Promise<MemberActor | null> {
    const [row] = await this.sql<{ account_id: string; member_id: string | null }[]>`
      SELECT a.id AS account_id, m.id AS member_id FROM community.account_sessions s
      JOIN community.accounts a ON a.id = s.account_id
      LEFT JOIN community.members m ON m.account_id = a.id AND m.app_id = ${appId}
      WHERE s.token_hash = ${AccountSession.hash(token)} AND s.ended_at IS NULL
        AND s.expires_at > now() AND (s.app_id = ${appId} OR ${shared}) AND a.left_at IS NULL
        AND (a.suspended_until IS NULL OR a.suspended_until <= now())`;
    return row ? new MemberActor(appId, row.member_id, row.account_id) : null;
  }

  /**
   * 공통 앱 도메인의 앱 없는 요청(api/store, 2026-11-28)의 요청자: 그 공간의 끝나지 않은 세션의 계정 (탈퇴 · 정지가 아닌).
   * 그 도메인의 쿠키는 모든 앱이 함께 써서 어느 앱에서 연 세션이든 받는다. 앱이 없어 회원은 늘 null
   */
  async sharedActorFor(token: string, spaceId: string): Promise<MemberActor | null> {
    const [row] = await this.sql<{ account_id: string }[]>`
      SELECT a.id AS account_id FROM community.account_sessions s
      JOIN community.accounts a ON a.id = s.account_id
      WHERE s.token_hash = ${AccountSession.hash(token)} AND s.ended_at IS NULL
        AND s.expires_at > now() AND a.space_id = ${spaceId} AND a.left_at IS NULL
        AND (a.suspended_until IS NULL OR a.suspended_until <= now())`;
    return row ? new MemberActor(null, null, row.account_id) : null;
  }

  /**
   * 이 브라우저가 누구인가: 로그인한 계정 · 이 앱의 회원(참여 전이면 null)과 쓰기 요청의 확인 값(회원 쿠키로 만든 MemberCsrf).
   * 쿠키가 없으면 모두 null
   */
  async me(actor: Actor, place: MemberPlace, memberCookie: string | null): Promise<MemberMeView> {
    await this.lookups.assertVisible('member-app', actor, [place.appId], '없는 주소예요');
    if (!memberCookie) return new MemberMeView(null, null, null);
    // 쿠키를 실은 쓰기는 이 값이 있어야 한다 (MemberGuard): 끝난 로그인의 쿠키가 남은 브라우저(비밀번호 초기화 · 30일)도
    // 이 값을 실어 다시 로그인 · 가입할 수 있게, 로그인이 없어도 쿠키의 값을 준다
    const csrf = this.csrf.tokenOf(memberCookie);
    if (!(actor instanceof MemberActor) || actor.appId !== place.appId)
      return new MemberMeView(null, null, csrf);
    const account = await this.row(accounts, { id: actor.accountId, space_id: place.spaceId });
    if (!account) return new MemberMeView(null, null, csrf);
    const member =
      actor.id === null ? null : await this.row(members, { id: actor.id, app_id: place.appId });
    const self = member
      ? new MemberSelfView(member, new Date(member.joined_at.getTime() + Member.JOIN_WAIT_MS))
      : null;
    return new MemberMeView(new AccountSelfView(account), self, csrf);
  }

  /**
   * 앱 없이 이 브라우저가 누구인가 (2026-11-27, 공통 앱 도메인의 GET api/store/me): 로그인한 계정과 쓰기 확인 값. 회원(앱 참여)은 늘 null.
   * 그 도메인의 쿠키는 모든 앱이 함께 써서 어느 앱에서 연 로그인이든, 앱 없이 연 로그인이든 받는다
   */
  async sharedMe(
    actor: Actor,
    place: SharedPlace,
    memberCookie: string | null,
  ): Promise<MemberMeView> {
    if (!memberCookie) return new MemberMeView(null, null, null);
    const csrf = this.csrf.tokenOf(memberCookie);
    if (!(actor instanceof MemberActor) || actor.appId !== null)
      return new MemberMeView(null, null, csrf);
    const account = await this.row(accounts, { id: actor.accountId, space_id: place.spaceId });
    return new MemberMeView(account ? new AccountSelfView(account) : null, null, csrf);
  }

  /** 쓰기 요청의 확인 값이 이 쿠키의 것과 맞는가 (MemberGuard) */
  csrfMatches(cookie: string, token: unknown): boolean {
    return this.csrf.matches(cookie, token);
  }

  /**
   * 앱 소식 메일을 받을 주소 (Lookups 'member-news-address', 서버 자신만, 2026-12-01): 회원 id → 메일 주소.
   * 소식 메일을 켰고 앱에서 나가지 않았고 계정이 탈퇴 · 정지가 아니며 메일이 있는 회원만
   */
  newsAddresses(actor: Actor, ids: readonly string[]): Promise<ReadonlyMap<string, string>> {
    return this.mailAddresses(actor, ids, this.sql`m.news_mail_at IS NOT NULL`);
  }

  /**
   * 회원 알림 메일을 받을 주소 (Lookups 'member-address', 서버 자신만, 2026-11-29): 회원 id → 메일 주소.
   * 알림 메일을 켰고 앱에서 나가지 않았고 계정이 탈퇴 · 정지가 아니며 메일이 있는 회원만. 주소는 앱 · AI에 가지 않고 메일 플러그인이 보낼 때만 묻는다
   */
  notifyAddresses(actor: Actor, ids: readonly string[]): Promise<ReadonlyMap<string, string>> {
    return this.mailAddresses(actor, ids, this.sql`m.notify_mail_at IS NOT NULL`);
  }

  /** 회원 id → 닉네임 (Lookups 'member-name', 관리자 · 서버 자신만, 2026-12-01 앱 구독자 탭). 나간 회원은 빼고 */
  async nicknames(actor: Actor, ids: readonly string[]): Promise<ReadonlyMap<string, string>> {
    if (!(actor instanceof OwnerActor || actor instanceof SystemActor) || ids.length === 0)
      return new Map();
    const rows = await this.sql<{ id: string; nickname: string }[]>`
      SELECT id, nickname FROM community.members
      WHERE id = ANY(${ids}::uuid[]) AND left_at IS NULL`;
    return new Map(rows.map((r) => [r.id, r.nickname]));
  }

  private async mailAddresses(
    actor: Actor,
    ids: readonly string[],
    on: ReturnType<typeof this.sql>,
  ): Promise<ReadonlyMap<string, string>> {
    if (!(actor instanceof SystemActor) || ids.length === 0) return new Map();
    const rows = await this.sql<{ id: string; email: string }[]>`
      SELECT m.id, a.email FROM community.members m
      JOIN community.accounts a ON a.id = m.account_id
      WHERE m.id = ANY(${ids}::uuid[]) AND ${on} AND m.left_at IS NULL
        AND a.left_at IS NULL AND a.email IS NOT NULL
        AND (a.suspended_until IS NULL OR a.suspended_until <= now())`;
    return new Map(rows.map((r) => [r.id, r.email]));
  }
}
