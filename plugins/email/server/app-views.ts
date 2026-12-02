import type { AppMailRow, SendRow } from './tables';
import type { SendView } from './views';

// 앱 소식 메일이 내보내는 모양 (2026-12-01). 앱 함수 · 에이전트에게는 snake_case, 콘솔에는 camelCase. 주소는 어디에도 싣지 않는다.
// 웹이 타입으로 가져오므로 표 인터페이스 · views 말고는 가져오지 않는다

/** 앱 하나의 메일 설정 (줄이 없으면 기본값) */
export type AppMailSettings = Pick<
  AppMailRow,
  'daily_max' | 'quiet_from' | 'quiet_to' | 'time_zone' | 'sender_name' | 'post_notices'
>;

/** 앱의 받는 사람 수: 방문자 구독 · 회원 · 주소로 하나만 센 합계 */
export type Audience = { subscribers: number; members: number; total: number };

/** 앱 소식 메일의 받는 사람 수 (앱 함수 · 에이전트) */
export class AppAudienceView {
  constructor(private readonly people: Audience) {}

  toJSON() {
    return { ...this.people };
  }
}

/** 앱 소식 메일을 남긴 답 (앱 함수 · 에이전트) */
export class AppSendMadeView {
  constructor(
    private readonly row: Readonly<SendRow>,
    private readonly people: Audience,
  ) {}

  toJSON() {
    const r = this.row;
    return {
      send_id: r.id,
      status: r.status,
      subject: r.title,
      recipients: r.status === 'draft' || r.status === 'ready' ? this.people.total : r.total,
      /** 에이전트가 올릴 결재. 함수가 남긴 소식은 관리자가 콘솔에서 보내기를 누른다 (null) */
      approval:
        r.source === 'agent'
          ? { action: 'email.app.send', target_kind: 'email_send', target_version: 1 }
          : null,
    };
  }
}

/** 앱 소식 메일 한 통 (관리자, 승인 화면): 받을 사람 수 · 제목 · 본문 · 실제로 나갈 모양 */
export class AppSendDetailView {
  constructor(
    private readonly row: Readonly<SendRow>,
    private readonly people: number,
    /** 받는 사람이 볼 메일 (HTML 문서, 화면은 스크립트 없는 틀에 넣는다) */
    private readonly html: string,
  ) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      appId: r.app_id,
      appName: r.app_name,
      /** 받는 사람 목록의 메일이면 그 목록 (appName이 목록 이름, 2026-12-01) */
      listId: r.list_id,
      subject: r.title,
      body: r.body ?? '',
      status: r.status,
      source: r.source,
      posts: [...r.posts],
      recipients: r.status === 'draft' || r.status === 'ready' ? this.people : r.total,
      sent: r.sent,
      failed: r.failed,
      sendAfter: r.send_after?.toISOString() ?? null,
      createdAt: r.created_at.toISOString(),
      html: this.html,
    };
  }
}

/** 앱 하나의 소식 메일 설정 · 받는 사람 수 · 오늘 만든 수 · 최근 소식 (관리자, 일 › 메일 구독) */
export class AppMailView {
  constructor(
    private readonly settings: AppMailSettings,
    private readonly people: Audience,
    private readonly today: number,
    private readonly recent: readonly SendView[],
  ) {}

  toJSON() {
    const s = this.settings;
    return {
      dailyMax: s.daily_max,
      quietFrom: s.quiet_from,
      quietTo: s.quiet_to,
      timeZone: s.time_zone,
      senderName: s.sender_name,
      postNotices: s.post_notices,
      audience: { ...this.people },
      today: this.today,
      sends: this.recent.map((v) => v.toJSON()),
    };
  }
}
