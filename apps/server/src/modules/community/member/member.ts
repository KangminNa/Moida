import {
  BaseEntity,
  Conflict,
  DomainEvent,
  Forbidden,
  RuleViolation,
  TableEntity,
} from '../../platform';
import type { MemberNew, MemberRow } from '../community.tables';
import { MemberDecidedView, MemberResetView } from '../moderation/moderation.view';
import { MemberSelfView } from './member.view';
import { Nickname } from './nickname.policy';

// 앱의 회원 하나 (community.members, 스토어 3-1): 스토어 계정(Account)의 "앱 참여"다 (2026-11-26).
// 메일 · 아이디 · 비밀번호 · 로그인은 계정의 것이고, 닉네임 · 차단 · 가입 대기 · 앱 약관 동의 · 글은 앱마다 이 회원의 것이다.
// 앱에서 나가면(leave) 계정과의 연결을 끊고 닉네임을 지운다. IP는 갖지 않는다. 관리자가 아니다 (원칙 10)
export class Member extends TableEntity<MemberRow, MemberNew> {
  /** 가입하고 이만큼 지나야 글 · 댓글을 쓴다 (스팸, 11.0) */
  static readonly JOIN_WAIT_MS = 5 * 60_000;
  /** 닉네임은 이 간격에 한 번 바꾼다 (자주 바꿔 다른 사람인 척하지 못하게) */
  static readonly RENAME_DAYS = 7;
  private static readonly DAY_MS = 86_400_000;
  /** 무기한 차단의 끝 (DB의 infinity는 Date로 읽히지 않아 먼 날짜로 둔다) */
  static readonly FOREVER = new Date('9999-12-31T00:00:00Z');
  /** 나간 회원이 글 · 댓글 · 관리 화면에 보이는 이름 (Nickname이 회원에게는 막는다) */
  static readonly LEFT_NAME = '탈퇴한 회원';
  /** 회원 알림 메일을 켜고 끈 이벤트 (메일 플러그인이 받는 사람 목록을 맞춘다, 2026-11-29) */
  static readonly NOTIFY = 'community.member.notify';
  /** 앱 소식 메일을 켜고 끈 이벤트 (2026-12-01, 메일 플러그인이 앱의 받는 사람 목록을 맞춘다) */
  static readonly APP_NEWS = 'community.member.news';

  /**
   * 앱 참여: 계정 하나가 이 앱의 회원이 된다. 만 14세 확인은 계정의 것을 옮겨 적는다.
   * 닉네임 규칙은 Nickname, 닉네임 겹침 · 같은 계정의 두 번째 참여는 DB가 본다 (409)
   */
  static enter(
    appId: string,
    accountId: string,
    nickname: string,
    ageConfirmedAt: Date,
    now: Date,
  ): Member {
    const clean = Nickname.clean(nickname);
    return new Member(
      {
        id: BaseEntity.newId(),
        app_id: appId,
        account_id: accountId,
        nickname: clean,
        nickname_key: Nickname.keyOf(clean),
        age_confirmed_at: ageConfirmedAt,
        joined_at: now,
      },
      true,
    );
  }

  static restore(row: MemberRow): Member {
    return new Member(row);
  }

  /** 이 회원의 계정 (나간 회원은 null) */
  get accountId(): string | null {
    return this.row.account_id;
  }

  get nickname(): string {
    return this.row.nickname;
  }

  /** 이 앱의 알림 메일을 받기로 했는가 (기본 꺼짐) */
  get notifyOn(): boolean {
    return this.row.notify_mail_at !== null && this.row.notify_mail_at !== undefined;
  }

  /** 이 앱의 소식 메일을 받기로 했는가 (기본 꺼짐, 2026-12-01) */
  get appNewsOn(): boolean {
    return this.row.news_mail_at !== null && this.row.news_mail_at !== undefined;
  }

  /**
   * 회원 알림 메일 받기 (내 정보, 2026-11-29 원칙 7의 예외): 바뀔 때만 이벤트를 남긴다. 나간 회원은 켜지 못한다.
   * spaceId: 이벤트의 공간 (회원 줄에는 없어 부르는 쪽이 준다). tell: false면 남기지 않는다 (메일의 해지 링크로
   * 메일 플러그인의 목록에서 이미 빠졌을 때)
   */
  setNotify(on: boolean, now: Date, spaceId: string, tell = true): void {
    this.switchMail('notify_mail_at', Member.NOTIFY, this.notifyOn, on, now, spaceId, tell);
  }

  /**
   * 앱 소식 메일 받기 (가입 · 참여 · 내 정보, 2026-12-01): 앱 함수 · 에이전트가 쓴 소식을 관리자가 승인하면 이 앱의 구독자와 함께 받는다.
   * 규칙은 알림 메일과 같다 (바뀔 때만 이벤트, 나간 회원은 켜지 못함, tell: false는 해지 링크로 이미 빠졌을 때)
   */
  setAppNews(on: boolean, now: Date, spaceId: string, tell = true): void {
    this.switchMail('news_mail_at', Member.APP_NEWS, this.appNewsOn, on, now, spaceId, tell);
  }

  private switchMail(
    column: 'notify_mail_at' | 'news_mail_at',
    topic: string,
    was: boolean,
    on: boolean,
    now: Date,
    spaceId: string,
    tell: boolean,
  ): void {
    if (on && this.row.left_at) throw new Conflict('이미 나간 앱이에요');
    if (on === was) return;
    this.put(column, on ? now : null);
    if (tell)
      this.record(
        new DomainEvent(topic, 1, spaceId, { appId: this.row.app_id, memberId: this.id, on }),
      );
  }

  /**
   * 참여할 때 동의한 이 앱의 약관 버전 (앱이 자기 약관을 공개했을 때만, 없으면 null).
   * 맞는 버전인지는 Service가 TermsConsent로 본다 (화면을 연 뒤 약관이 바뀌었으면 409로 다시 읽게)
   */
  agree(termsVersion: number | null, privacyVersion: number | null): void {
    this.put('terms_version', termsVersion);
    this.put('privacy_version', privacyVersion);
  }

  /**
   * 앱에서 나가기 (계정 탈퇴도 모든 앱에서 이것을 한다): 계정과의 연결 · 닉네임 · 차단 메모 · 마지막 접근을 지운다.
   * 줄은 남긴다: 글 · 댓글 · 신고 · 결정 기록이 회원 id를 가리킨다 (글은 "탈퇴한 회원"으로 보인다).
   * 겹침 열쇠 'left:<id>'는 DB CHECK가 나간 줄에만 받는다. 로그인(계정의 것)은 그대로다. 이미 나갔으면 409.
   * 알림 메일 · 앱 소식 메일도 끈다 (메일 플러그인이 받는 사람 목록에서 뺀다)
   */
  leave(now: Date, spaceId: string): void {
    if (this.row.left_at) throw new Conflict('이미 나간 앱이에요');
    this.setNotify(false, now, spaceId);
    this.setAppNews(false, now, spaceId);
    this.put('left_at', now);
    this.put('account_id', null);
    this.put('nickname', Member.LEFT_NAME);
    this.put('nickname_key', `left:${this.id}`);
    this.put('block_note', null);
    this.put('renamed_at', null);
    this.put('last_seen_at', null);
  }

  /** 닉네임 바꾸기: 차단 중이면 못 하고, RENAME_DAYS에 한 번. 같은 닉네임이면 그대로 */
  rename(nickname: string, now: Date): void {
    this.assertActive(now);
    const clean = Nickname.clean(nickname);
    if (clean === this.row.nickname) return;
    const last = this.row.renamed_at;
    if (last && now.getTime() - last.getTime() < Member.RENAME_DAYS * Member.DAY_MS)
      throw new RuleViolation(`닉네임은 ${Member.RENAME_DAYS}일에 한 번 바꿀 수 있어요`);
    this.put('nickname', clean);
    this.put('nickname_key', Nickname.keyOf(clean));
    this.put('renamed_at', now);
  }

  /**
   * 관리자의 차단 (3-1c): until까지, 없으면 무기한(FOREVER). 이 앱에서만: 차단 중이면 쓰기 · 신고 · 닉네임 바꾸기가 403이고
   * 로그인 · 읽기 · 자기 글 지우기는 된다 (차단된 것을 내 정보에서 본다). 모든 앱에서 막는 것은 계정 정지(Account.suspend)
   */
  block(until: Date | null, now: Date): void {
    const end = until ?? Member.FOREVER;
    if (end.getTime() <= now.getTime() || end.getTime() > Member.FOREVER.getTime())
      throw new RuleViolation('차단이 끝나는 때는 지금보다 뒤여야 해요');
    this.put('blocked_until', end);
  }

  /** 차단 풀기: 차단 중인 회원만 (아니면 409) */
  unblock(now: Date): void {
    const until = this.row.blocked_until;
    if (!until || until.getTime() <= now.getTime()) throw new Conflict('차단된 회원이 아니에요');
    this.put('blocked_until', null);
  }

  /** 글 · 댓글을 쓰기 전에: 차단 중이면 403, 참여하고 JOIN_WAIT_MS가 지나지 않았으면 422 (스팸 계정이 가입하자마자 쓰지 못하게) */
  assertCanWrite(now: Date): void {
    this.assertActive(now);
    if (now.getTime() - this.row.joined_at.getTime() < Member.JOIN_WAIT_MS)
      throw new RuleViolation(`가입하고 ${Member.JOIN_WAIT_MS / 60_000}분 뒤부터 쓸 수 있어요`);
  }

  /** 쓰기 · 신고 · 닉네임 바꾸기 전에: 차단 중이면 403 (무기한 차단은 FOREVER) */
  assertActive(now: Date): void {
    const until = this.row.blocked_until;
    if (!until || until.getTime() <= now.getTime()) return;
    const day = until.toISOString().slice(0, 10);
    throw new Forbidden(
      'member',
      until.getTime() >= Member.FOREVER.getTime()
        ? '차단된 회원이에요'
        : `차단된 회원이에요 (${day}까지)`,
    );
  }

  /** 관리자 결정 뒤의 회원 (차단 · 풀기) */
  decidedView(): MemberDecidedView {
    return new MemberDecidedView(this.row);
  }

  /** 관리자의 비밀번호 초기화 답 (비밀번호는 계정의 것, 임시 비밀번호는 이 답에 한 번만) */
  resetView(loginId: string | null, password: string): MemberResetView {
    return new MemberResetView(this.row, loginId, password);
  }

  view(): MemberSelfView {
    return new MemberSelfView(
      this.row,
      new Date(this.row.joined_at.getTime() + Member.JOIN_WAIT_MS),
    );
  }
}
