import type { UsageKind } from './tables';

// 이 패키지가 내보내는 모양 (콘솔 · 방문자 모두 camelCase)

export class TakeView {
  constructor(private readonly ok: boolean) {}

  toJSON() {
    return { ok: this.ok };
  }
}

export class UsageView {
  constructor(
    private readonly today: ReadonlyMap<UsageKind, { sent: number; blocked: number }>,
    private readonly month: number,
    private readonly monthBlocked: number,
    private readonly dailyMax: number,
    private readonly monthlyMax: number,
    private readonly bulkShare: number,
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
    };
  }
}

export class OverviewView {
  constructor(
    /** SMTP 설정을 마쳐 보낼 수 있는가 */
    private readonly ready: boolean,
    private readonly usage: UsageView,
  ) {}

  toJSON() {
    return { ready: this.ready, usage: this.usage.toJSON() };
  }
}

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
