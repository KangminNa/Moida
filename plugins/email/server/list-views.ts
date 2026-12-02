import type { ListRow, SendRow, SubscriberRow } from './tables';

// 받는 사람 목록이 내보내는 모양 (2026-12-01). 관리자(콘솔)에게만 주소를 싣고, 에이전트에게는 이름 · 수만 (원칙 8과 같은 뜻:
// 주소는 AI를 거치지 않는다). 웹이 타입으로 가져오므로 표 인터페이스 말고는 가져오지 않는다

/** 목록 하나의 확인된 사람 · 확인을 기다리는 사람 수 · 오늘 만든 메일 수 */
export type ListCounts = { confirmed: number; pending: number; today: number };

/** 목록에 넣은 사람 하나 (관리자) */
export class ListPersonView {
  constructor(private readonly row: Readonly<SubscriberRow>) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      name: r.person_name ?? '',
      address: r.address,
      status: r.status,
      confirmedAt: r.confirmed_at?.toISOString() ?? null,
      createdAt: r.created_at.toISOString(),
    };
  }
}

/** 목록에서 보낸 메일 한 통 (관리자, 최근 것) */
export class ListSendView {
  constructor(private readonly row: Readonly<SendRow>) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      subject: r.title,
      status: r.status,
      total: r.total,
      sent: r.sent,
      failed: r.failed,
      createdAt: r.created_at.toISOString(),
    };
  }
}

/** 목록 하나 (관리자, 일 › 메일 구독) */
export class ListView {
  constructor(
    private readonly row: Readonly<ListRow>,
    private readonly counts: ListCounts,
    private readonly people: readonly ListPersonView[],
    private readonly recent: readonly ListSendView[],
  ) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      name: r.name,
      dailyMax: r.daily_max,
      ...this.counts,
      people: this.people.map((p) => p.toJSON()),
      recent: this.recent.map((s) => s.toJSON()),
    };
  }
}

/** 관리자의 목록들 */
export class ListsView {
  constructor(private readonly lists: readonly ListView[]) {}

  toJSON() {
    return { lists: this.lists.map((l) => l.toJSON()) };
  }
}

/** 에이전트가 보는 목록 (mail_lists): 이름 · 확인된 사람 수 · 하루 한도 · 오늘 만든 수. 주소 · 사람 이름은 없다 */
export class AgentListsView {
  constructor(private readonly lists: readonly (Readonly<ListRow> & ListCounts)[]) {}

  toJSON() {
    return {
      lists: this.lists.map((l) => ({
        name: l.name,
        confirmed: l.confirmed,
        daily_max: l.daily_max,
        today: l.today,
      })),
    };
  }
}
