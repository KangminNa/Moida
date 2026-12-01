import type { SubscriberAsked, SubscriberStatus } from './tables';

/**
 * 앱의 받는 사람 한 명을 읽은 모양 (구독자 줄 + 회원 알림 줄을 이어서 읽는다, people.ts).
 * row_id: 구독자 줄(email.subscribers)의 id, 회원 알림만 켠 회원은 null. name: 회원 닉네임 (코어에 묻는다)
 */
export type PersonRow = {
  row_id: string | null;
  member_id: string | null;
  address: string | null;
  status: SubscriberStatus;
  gets_posts: boolean;
  gets_news: boolean;
  asked: readonly SubscriberAsked[];
  notify: boolean;
  created_at: Date;
  last_at: Date | null;
  name: string | null;
};

/** 화면의 상태: 확인 대기 · 구독 중(받는 것이 하나라도) · 해지(받는 것이 없다) */
export function stateOf(p: PersonRow): 'pending' | 'active' | 'off' {
  if (p.status === 'pending') return 'pending';
  return p.gets_posts || p.gets_news || p.notify ? 'active' : 'off';
}

/** 줄의 열쇠: 회원은 회원 id, 방문자 구독자는 구독자 줄 id */
export function personId(p: PersonRow): string {
  return p.member_id ?? p.row_id ?? '';
}

/** 받는 사람 한 명 (관리자, 앱 관리 › 구독자 탭) */
export class PersonView {
  constructor(private readonly p: PersonRow) {}

  toJSON() {
    const p = this.p;
    return {
      id: personId(p),
      /** subscriber: 방문자 구독자, member: 앱 회원 */
      kind: p.member_id ? 'member' : 'subscriber',
      name: p.name,
      /** 회원 알림만 켠 회원은 주소를 이 표에 두지 않는다 (보낼 때만 코어에 묻는다) */
      address: p.address,
      state: stateOf(p),
      gets: { posts: p.gets_posts, news: p.gets_news, notify: p.notify },
      /** 관리자가 켜자고 한 것 (그 사람이 확인 메일에서 고르면 사라진다) */
      asked: [...p.asked],
      createdAt: p.created_at.toISOString(),
      lastMailAt: p.last_at?.toISOString() ?? null,
    };
  }
}

/** 구독자 탭 한 쪽 */
export class PeopleView {
  constructor(
    private readonly people: readonly PersonRow[],
    private readonly total: number,
    private readonly page: number,
    private readonly pages: number,
    private readonly counts: Readonly<Record<'all' | 'active' | 'pending' | 'off', number>>,
    private readonly direct: { max: number; today: number },
  ) {}

  toJSON() {
    return {
      people: this.people.map((p) => new PersonView(p).toJSON()),
      /** 거른 결과의 수 */
      total: this.total,
      page: this.page,
      pages: this.pages,
      /** 거르기 전 상태마다의 수 */
      counts: { ...this.counts },
      /** 관리자 직접 보내기: 앱마다 하루 한도 · 오늘 보낸 수 */
      direct: { ...this.direct },
    };
  }
}

/** 직접 보내기 전에 보는 받는 사람 수 (해지 · 확인 대기 · 주소 없는 회원은 빠진다) */
export class DirectCountView {
  constructor(
    private readonly picked: number,
    private readonly receivers: number,
  ) {}

  toJSON() {
    return {
      picked: this.picked,
      receivers: this.receivers,
      skipped: this.picked - this.receivers,
    };
  }
}

/** 직접 보내기를 대기열에 올렸다 */
export class DirectSentView {
  constructor(
    private readonly sendId: string,
    private readonly total: number,
  ) {}

  toJSON() {
    return { sendId: this.sendId, total: this.total };
  }
}

export type MailHistoryRow = {
  title: string;
  kind: string;
  status: string;
  at: Date | null;
  created_at: Date;
};

/** 한 사람이 받은 메일 (최근 것부터) */
export class MailHistoryView {
  constructor(private readonly rows: readonly MailHistoryRow[]) {}

  toJSON() {
    return {
      mails: this.rows.map((r) => ({
        title: r.title,
        /** post 새 글 소식 · app 앱 소식 · direct 직접 보냄 · notify 회원 알림 */
        kind: r.kind,
        /** queued · sending · sent · failed */
        status: r.status,
        at: r.at?.toISOString() ?? null,
        createdAt: r.created_at.toISOString(),
      })),
    };
  }
}

export type PrefsRow = {
  id: string;
  app_name: string | null;
  member_id: string | null;
  status: SubscriberStatus;
  gets_posts: boolean;
  gets_news: boolean;
  asked: readonly SubscriberAsked[];
};

/** 받는 것 바꾸기 화면 (메일의 링크를 연 사람, 열쇠 하나의 줄들) */
export class PrefsView {
  constructor(private readonly rows: readonly PrefsRow[]) {}

  toJSON() {
    return {
      apps: this.rows.map((r) => ({
        id: r.id,
        app: r.app_name ?? '',
        member: r.member_id !== null,
        confirmed: r.status === 'active',
        posts: r.gets_posts,
        news: r.gets_news,
        asked: [...r.asked],
      })),
    };
  }
}
