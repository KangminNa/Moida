import type { ServiceRunRow } from '../task.tables';

// 바깥 요청 하나의 응답 모양 (docs/바깥연결.md, 2026-12-07): 바깥 서비스의 GET · 웹훅 본문 · 관리자의 최근 요청이 같은 모양이다.
// 지시 · 자료는 싣지 않는다 (보낸 쪽이 안다). 결과의 원본은 GET이고 웹훅은 알림이다

export class ServiceRunView {
  constructor(
    private readonly row: Readonly<ServiceRunRow>,
    /** 큐에서 앞에 있는 요청 수 (기다리는 중일 때만, 아니면 null) */
    private readonly position: number | null,
  ) {}

  toJSON() {
    const r = this.row;
    const finished = r.status === 'done' || r.status === 'failed';
    return {
      id: r.id,
      requestId: r.request_id,
      label: r.label,
      status: r.status,
      position: r.status === 'queued' ? this.position : null,
      format: r.format,
      result:
        finished && r.result_text !== null ? { text: r.result_text, json: r.result_json } : null,
      error: r.error,
      costMicros: r.cost_micros,
      createdAt: r.created_at.toISOString(),
      startedAt: r.started_at?.toISOString() ?? null,
      finishedAt: r.finished_at?.toISOString() ?? null,
    };
  }
}

/** 최근 요청 (관리자, 키 하나) */
export class ServiceRunListView {
  constructor(private readonly items: readonly ServiceRunView[]) {}

  toJSON() {
    return { items: this.items.map((v) => v.toJSON()) };
  }
}
