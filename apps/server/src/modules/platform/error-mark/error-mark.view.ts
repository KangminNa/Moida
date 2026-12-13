import type { ErrorMarkRow } from '../platform.tables';

// 모은 오류의 읽기 모양 (관리자 · 에이전트). 웹이 `import type`으로 가져온다.
// 글은 남길 때 이미 비밀값 · 개인정보 · id를 지운 것이다 (ErrorSighting)

/** 오류 한 줄. stack은 하나를 읽을 때만 싣는다 (목록은 가볍게) */
export class ErrorMarkView {
  constructor(
    private readonly row: Readonly<ErrorMarkRow>,
    private readonly withStack = true,
  ) {}

  get id(): string {
    return this.row.id;
  }

  /** 고치기 일의 요청 열쇠에 쓰는 회차 (고친 뒤 다시 나면 오른다) */
  get round(): number {
    return this.row.round;
  }

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      /** http REST · mcp 도구 · event 멈춘 이벤트 · task 실패한 일 */
      source: r.source,
      /** REST는 "GET /api/rooms/:id", 도구는 이름, 이벤트는 주제, 일은 종류 */
      place: r.place,
      code: r.code,
      message: r.message,
      ...(this.withStack ? { stack: r.stack } : {}),
      count: r.count,
      /** 고친 뒤 다시 난 횟수 + 1 */
      round: r.round,
      /** open 새로 · 다시 / fixing 고치는 중 / fixed 고침 / ignored 우리 탓 아님 */
      status: r.status,
      note: r.note,
      settledBy: r.settled_by,
      settledAt: r.settled_at?.toISOString() ?? null,
      firstAt: r.first_at.toISOString(),
      lastAt: r.last_at.toISOString(),
      version: r.version,
    };
  }
}

/** 오류 목록 (마지막에 난 것부터) */
export class ErrorMarkListView {
  constructor(private readonly items: readonly ErrorMarkView[]) {}

  /** 고치기 일을 열 후보 (task의 SelfFixService) */
  get marks(): readonly ErrorMarkView[] {
    return this.items;
  }

  toJSON() {
    return { items: this.items.map((i) => i.toJSON()) };
  }
}
