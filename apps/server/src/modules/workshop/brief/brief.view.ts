import type {
  BriefLineRow,
  CommentRow,
  ItemRow,
  ItemVersionRow,
  RoomRow,
} from '../workshop.tables';

// 작업 기억의 응답 모양 (작업장 W3a, docs/작업장.md 14.1). 화면(주인 · 회원)과 에이전트의 일(next_jobs의 room)이 보는 칸이 달라 나눈다

/** 기억 한 줄 (화면). 쓴 사람의 id는 싣지 않는다: 쓴 쪽(관리자 · 에이전트)만 */
export class BriefLineView {
  constructor(private readonly row: Readonly<BriefLineRow>) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      section: r.section,
      body: r.body,
      byKind: r.by_kind,
      proposedEnd: r.proposed_end,
      endedAt: r.ended_at?.toISOString() ?? null,
      endedBy: r.ended_by,
      version: r.version,
      createdAt: r.created_at.toISOString(),
    };
  }
}

/** 작업의 기억: 끝내지 않은 줄(쓴 순서) · 최근에 끝낸 줄 · 쓸 수 있는가 (주인만) */
export class BriefView {
  constructor(
    private readonly live: readonly Readonly<BriefLineRow>[],
    private readonly ended: readonly Readonly<BriefLineRow>[],
    private readonly writable: boolean,
    private readonly max: number,
  ) {}

  toJSON() {
    return {
      lines: this.live.map((r) => new BriefLineView(r).toJSON()),
      ended: this.ended.map((r) => new BriefLineView(r).toJSON()),
      used: this.live.reduce((n, r) => n + r.body.length, 0),
      max: this.max,
      writable: this.writable,
    };
  }
}

/** 지난번 이후 바뀐 것 한 줄: 새 판이나 댓글 */
export type RoomChangeRow =
  | (Pick<ItemVersionRow, 'n' | 'by_kind' | 'note' | 'created_at'> &
      Pick<ItemRow, 'title'> & { change: 'version' })
  | (Pick<CommentRow, 'by_kind' | 'body' | 'created_at'> & { change: 'comment' });

/** 에이전트의 일에 싣는 작업 (next_jobs의 room, 러너가 틀 room으로 그린다). 사람이 쓴 글은 자료일 뿐이다 */
export class RoomJobView {
  constructor(
    private readonly room: Readonly<RoomRow>,
    private readonly lines: readonly Readonly<BriefLineRow>[],
    private readonly changes: readonly RoomChangeRow[],
    private readonly since: Date | null,
    /** 작업이 고른 템플릿 (W4a, TemplateJobLineView) */
    private readonly templates: readonly { toJSON(): unknown }[],
    /** 앞 작업에서 받은 것 (H 넘겨주기, HandoffJobView). 읽기만 */
    private readonly received: readonly { toJSON(): unknown }[] = [],
  ) {}

  toJSON() {
    const r = this.room;
    return {
      id: r.id,
      name: r.name,
      goal: r.goal,
      kind: r.kind,
      brief: this.lines.map((l) => ({
        id: l.id,
        section: l.section,
        body: l.body,
        by: l.by_kind,
        proposed_end: l.proposed_end,
      })),
      since: this.since?.toISOString() ?? null,
      templates: this.templates,
      received: this.received.map((r) => r.toJSON()),
      changes: this.changes.map((c) =>
        c.change === 'version'
          ? {
              at: c.created_at.toISOString(),
              kind: 'version',
              by: c.by_kind,
              text: `${c.title} v${c.n}${c.note ? `: ${c.note}` : ''}`.slice(0, 200),
            }
          : {
              at: c.created_at.toISOString(),
              kind: 'comment',
              by: c.by_kind,
              text: c.body.replace(/\s+/g, ' ').slice(0, 200),
            },
      ),
    };
  }
}

/** 에이전트의 기억 쓰기 결과 (MCP room_brief): 더한 줄 · 끝낸 줄 · 끝낼 것을 제안한 관리자 줄 */
export class BriefWorkView {
  constructor(
    private readonly added: readonly string[],
    private readonly ended: readonly string[],
    private readonly proposed: readonly string[],
  ) {}

  toJSON() {
    return { added: this.added, ended: this.ended, proposed: this.proposed };
  }
}
