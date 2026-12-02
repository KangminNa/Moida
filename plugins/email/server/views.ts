import type { SendRow, SubscriberRow, UsageKind } from './tables';

// 이 패키지가 내보내는 모양 (콘솔 · 방문자 모두 camelCase)

/** 됐다 · 안 했다 */
export class DoneView {
  constructor(private readonly done: boolean) {}

  toJSON() {
    return { done: this.done };
  }
}

/** takeMail의 답: 이 한 통을 보내도 되는가 (서버 자신만 받는다) */
export class TakeView {
  constructor(private readonly ok: boolean) {}

  toJSON() {
    return { ok: this.ok };
  }
}

/** 메일 사용량 (콘솔의 메일 화면, 2026-11-27): 오늘 · 이번 달(UTC), 종류마다 보낸 수 · 막힌 수, 상한 */
export class UsageView {
  constructor(
    private readonly today: ReadonlyMap<UsageKind, { sent: number; blocked: number }>,
    private readonly month: number,
    private readonly monthBlocked: number,
    private readonly dailyMax: number,
    private readonly monthlyMax: number,
    private readonly bulkShare: number,
    /** 하루 상한 때문에 다음 날을 기다리는 소식 메일 수 */
    private readonly waiting: number,
  ) {}

  toJSON() {
    const kinds = [...this.today].map(([kind, n]) => ({ kind, sent: n.sent, blocked: n.blocked }));
    return {
      today: kinds.reduce((sum, k) => sum + k.sent, 0),
      todayBlocked: kinds.reduce((sum, k) => sum + k.blocked, 0),
      kinds,
      month: this.month,
      monthBlocked: this.monthBlocked,
      dailyMax: this.dailyMax,
      monthlyMax: this.monthlyMax,
      bulkShare: this.bulkShare,
      waiting: this.waiting,
    };
  }
}

/** 구독을 확인했다: 그 신청의 앱 이름들 */
export class SubscribedView {
  constructor(private readonly apps: readonly string[]) {}

  toJSON() {
    return { apps: [...this.apps] };
  }
}

/** 해지했다: 지운 앱 이름들 (이미 해지했으면 빈 목록) */
export class UnsubscribedView {
  constructor(private readonly apps: readonly string[]) {}

  toJSON() {
    return { apps: [...this.apps] };
  }
}

/** 구독자 한 명 (관리자) */
export class SubscriberView {
  constructor(private readonly row: Readonly<SubscriberRow>) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      appId: r.app_id,
      appName: r.app_name,
      /** 가입 때 소식 메일을 받기로 한 계정이면 true (앱 구독이 아니다, 2026-11-27) */
      member: r.account_id !== null,
      address: r.address,
      status: r.status,
      createdAt: r.created_at.toISOString(),
      confirmedAt: r.confirmed_at?.toISOString() ?? null,
    };
  }
}

/** 소식 한 번 (관리자). waiting: 보내기를 누르면 받을 사람 수 (ready · draft일 때). news는 가입자 소식 메일 (2026-11-27) */
export class SendView {
  constructor(
    private readonly row: Readonly<SendRow>,
    private readonly waiting: number,
  ) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      kind: r.kind,
      appName: r.app_name,
      title: r.title,
      link: r.link,
      /** 소식 메일의 본문 앞부분 (글 소식은 null) */
      preview: r.body === null ? null : r.body.slice(0, 300),
      status: r.status,
      total: r.status === 'ready' || r.status === 'draft' ? this.waiting : r.total,
      sent: r.sent,
      failed: r.failed,
      createdAt: r.created_at.toISOString(),
      finishedAt: r.finished_at?.toISOString() ?? null,
    };
  }
}

/** 메일 구독 화면 (관리자): 설정이 갖춰졌는지 · 오늘 보낸 수와 상한 · 소식 · 구독자 */
export class OverviewView {
  constructor(
    private readonly ready: boolean,
    private readonly open: boolean,
    private readonly usage: UsageView,
    private readonly sends: readonly SendView[],
    private readonly people: readonly SubscriberView[],
  ) {}

  toJSON() {
    return {
      ready: this.ready,
      open: this.open,
      usage: this.usage.toJSON(),
      sends: this.sends.map((s) => s.toJSON()),
      subscribers: this.people.map((s) => s.toJSON()),
    };
  }
}

/**
 * mail_news_draft의 답 (MCP): 이 send_id로 request_approval(action email.news.send, target_kind email_send,
 * target_version 1)을 올린다. recipients: 지금 받을 가입자 수 (승인할 때 다시 센다)
 */
export class NewsDraftView {
  constructor(
    private readonly row: Readonly<SendRow>,
    private readonly people: number,
  ) {}

  toJSON() {
    const r = this.row;
    return {
      send_id: r.id,
      status: r.status,
      subject: r.title,
      recipients: this.people,
      approval: { action: 'email.news.send', target_kind: 'email_send', target_version: 1 },
    };
  }
}

/** 소식 메일 한 통 (관리자, 승인 화면) */
export class NewsDetailView {
  constructor(
    private readonly row: Readonly<SendRow>,
    private readonly people: number,
    /** 실제로 나갈 모양 (템플릿에 담은 HTML 문서) */
    private readonly html: string,
  ) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      subject: r.title,
      body: r.body ?? '',
      status: r.status,
      /** 지금 받을 가입자 수 (draft) · 보낸 뒤면 보낸 대상 수 */
      recipients: r.status === 'draft' ? this.people : r.total,
      sent: r.sent,
      failed: r.failed,
      createdAt: r.created_at.toISOString(),
      /** 받는 사람이 볼 메일 (HTML 문서, 화면은 스크립트 없는 틀에 넣는다) */
      html: this.html,
    };
  }
}

/** 메일 템플릿 미리 보기 (2026-11-29): 지금 템플릿에 담은 소식 한 통의 HTML · 글자, 링크의 앞부분 */
export class MailPreviewView {
  constructor(
    private readonly html: string,
    private readonly text: string,
    private readonly site: string,
    private readonly foreign: boolean,
  ) {}

  toJSON() {
    return {
      html: this.html,
      text: this.text,
      /** 메일 속 링크의 앞부분 (https://호스트). 정하지 못했으면 '' */
      linkBase: this.site,
      /** 그 주소가 이 Moida의 웹 주소 · 공통 앱 도메인과 다른가 (경고만) */
      foreignLink: this.foreign,
    };
  }
}

/** 에이전트가 보낼 메일 한 통 (반복 작업 ↔ 자기 동작 사이에서만 오간다) */
export class MailItemView {
  constructor(
    readonly kind: 'confirm' | 'list_confirm' | 'ask' | 'post' | 'news' | 'app' | 'list' | 'direct',
    readonly address: string,
    readonly token: string,
    readonly apps: readonly string[],
    /** post일 때: 소식 · 받는 사람 */
    readonly sendId: string | null,
    readonly subscriberId: string | null,
    readonly title: string,
    readonly link: string,
    /** news일 때: 메일 본문 */
    readonly body: string = '',
  ) {}

  toJSON() {
    return {
      kind: this.kind,
      body: this.body,
      address: this.address,
      token: this.token,
      apps: [...this.apps],
      sendId: this.sendId,
      subscriberId: this.subscriberId,
      title: this.title,
      link: this.link,
    };
  }
}

/** 에이전트가 이번에 보낼 메일들 */
export class MailBatchView {
  constructor(private readonly items: readonly MailItemView[]) {}

  toJSON() {
    return { items: this.items.map((i) => i.toJSON()) };
  }
}

/** notify의 답 (앱 함수): 대기열에 올렸는가, 아니면 까닭 (off: 받기를 켜지 않은 회원, daily_limit: 오늘 한도) */
export class NotifyQueuedView {
  constructor(
    private readonly queued: boolean,
    private readonly reason: 'off' | 'daily_limit' | null,
  ) {}

  toJSON() {
    return { queued: this.queued, reason: this.reason };
  }
}

/** 앱의 회원 알림 메일 스위치 (관리자) */
export class NotifySwitchView {
  constructor(private readonly on: boolean) {}

  toJSON() {
    return { on: this.on };
  }
}

/** 회원 한 사람에게 갈 알림 메일 한 통 (서버 자신만 받는다): 10분 안의 알림을 함께 */
export class NotifyItemView {
  constructor(
    readonly memberId: string,
    readonly address: string,
    readonly token: string,
    readonly app: string,
    readonly notes: readonly { subject: string; body: string }[],
  ) {}

  toJSON() {
    return {
      memberId: this.memberId,
      address: this.address,
      token: this.token,
      app: this.app,
      notes: this.notes.map((n) => ({ subject: n.subject, body: n.body })),
    };
  }
}

/** claimNotify의 답 */
export class NotifyBatchView {
  constructor(private readonly items: readonly NotifyItemView[]) {}

  toJSON() {
    return { items: this.items.map((i) => i.toJSON()) };
  }
}
