import type { TaskStatus, WebFindRow } from '../task.tables';

// 찾기의 읽기 모양 (2026-12-12). 웹이 `import type`으로 가져온다.
// 상태는 에이전트가 닫았으면 done, 아니면 그 찾기의 일(요청 id 'web-find:<찾기>')의 상태에서 정한다

/** 찾기 한 줄에 그 일의 상태 · 마지막 실행 기록을 더한 모양 */
export type WebFindLine = WebFindRow & {
  task_id: string | null;
  task_status: TaskStatus | null;
  step: string | null;
  project_name: string | null;
  /** 이 찾기에 이어 물은 찾기 (있으면 마지막이 아니다) */
  next_id: string | null;
};

/** 앞 차례 한 줄 (이어 묻기의 흐름) */
export type WebFindEarlier = Pick<WebFindRow, 'id' | 'q' | 'result' | 'done_at'>;

/** 찾기 하나 (결과 화면) */
export class WebFindView {
  constructor(
    private readonly row: Readonly<WebFindLine>,
    private readonly before: readonly Readonly<WebFindEarlier>[] = [],
  ) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      q: r.q,
      conditions: r.conditions as string[],
      /** 이 찾기에서 로그인해 읽은 곳의 호스트 */
      logins: r.logins as string[],
      /** 앞 차례들 (첫 찾기부터). 결과는 화면이 펼칠 때 그대로 그린다 */
      earlier: this.before.map((e) => ({
        id: e.id,
        q: e.q,
        result: e.result as WebFindResultShape | null,
        done: e.done_at !== null,
      })),
      /** 이어 물은 찾기. 있으면 이 찾기에서는 이어 묻지 못한다 */
      nextId: r.next_id,
      projectId: r.project_id,
      projectName: r.project_name,
      /** 찾기의 일. 화면이 그 일의 실행 기록 신호(task.event.added)만 따라간다 */
      taskId: r.task_id,
      state: WebFindView.stateOf(r.done_at !== null, r.task_status),
      step: r.step,
      result: r.result as WebFindResultShape | null,
      doneAt: r.done_at?.toISOString() ?? null,
      createdAt: r.created_at.toISOString(),
      updatedAt: r.updated_at.toISOString(),
      version: r.version,
    };
  }

  /** queued(맡을 에이전트를 기다림) · running(찾는 중) · done · failed */
  static stateOf(done: boolean, task: TaskStatus | null): 'queued' | 'running' | 'done' | 'failed' {
    if (done || task === 'done') return 'done';
    if (task === 'running' || task === 'waiting') return 'running';
    if (task === 'failed' || task === 'cancelled') return 'failed';
    return 'queued';
  }
}

/** 최근 찾기 (결과 화면 옆 칸) */
export class WebFindListView {
  constructor(private readonly rows: readonly Readonly<WebFindLine>[]) {}

  toJSON() {
    return {
      items: this.rows.map((r) => ({
        id: r.id,
        q: r.q,
        state: WebFindView.stateOf(r.done_at !== null, r.task_status),
        cards: Array.isArray((r.result as { cards?: unknown } | null)?.cards)
          ? (r.result as { cards: unknown[] }).cards.length
          : 0,
        createdAt: r.created_at.toISOString(),
      })),
    };
  }
}

/** web_find_result의 답 (MCP, snake_case) */
export class WebFindToolView {
  constructor(private readonly row: Readonly<WebFindRow>) {}

  toJSON() {
    return { web_find_id: this.row.id, done: this.row.done_at !== null };
  }
}

/** 에이전트가 낸 결과의 모양 (WebFindResultInput이 만든다). 화면이 그대로 읽는다 */
export interface WebFindResultShape {
  conditions: { text: string; must: boolean; assumed: boolean }[];
  summary: string;
  cards: {
    title: string;
    source: string;
    url: string;
    facts: { label: string; value: string }[];
    why: string;
    readId: string | null;
    verified: 'source' | 'reviews';
  }[];
  dropped: { title: string; url: string; reason: string }[];
  /** loginUrl: 로그인해야 보이는 곳 (2026-12-12, 그 전 결과에는 없다) */
  sources: { name: string; read: number; blocked: boolean; loginUrl?: string | null }[];
  relax: string[];
  /** 결과물을 바라면 프로젝트로 정리하자는 까닭 (2026-12-12) */
  offerProject?: string | null;
}
