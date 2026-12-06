import type { AgentRow, ApprovalRow, ChatUpdateRow, TaskRow, TaskStatus } from '../task.tables';

// 프로젝트 작업공간의 지금 (콘솔 K2a, docs/작업장.md 19.4). 웹이 `import type`으로 가져온다.
// 작업(workshop.rooms) id는 값으로만 다룬다: 이름 · 종류 · 결과는 workshop의 작업공간 읽기(api/rooms/board)에 있다

/** 작업이 정해진 일 하나: 작업 줄에 물려받은 작업 id · 깊이 · 계획을 더한 모양 */
export type ActivityNode = Pick<
  TaskRow,
  'id' | 'parent_id' | 'status' | 'agent_id' | 'title' | 'created_at'
> & { room: string; depth: number; plan: unknown };

/** 기다리는 승인 한 줄 (그 일의 task_id로 작업에 묶인다) */
export type ActivityApproval = Pick<
  ApprovalRow,
  'id' | 'action' | 'target_kind' | 'target_id' | 'version' | 'note' | 'created_at'
> & { task_id: string };

/** 일의 마지막 소식 한 줄 */
export type ActivityUpdate = Pick<ChatUpdateRow, 'text' | 'created_at'> & { task_id: string };

const LIVE: readonly TaskStatus[] = ['queued', 'running', 'waiting'];

/** 작업마다 지금: 살아 있는 일이 있는 작업만. 승인을 기다리면 waiting, 아니면 working */
export class ProjectActivityView {
  constructor(
    private readonly nodes: readonly ActivityNode[],
    private readonly agents: ReadonlyMap<string, Pick<AgentRow, 'name' | 'lead'>>,
    private readonly updates: readonly ActivityUpdate[],
    private readonly approvals: readonly ActivityApproval[],
  ) {}

  toJSON() {
    const rooms = new Map<string, ActivityNode[]>();
    for (const n of this.nodes) rooms.set(n.room, [...(rooms.get(n.room) ?? []), n]);
    const out = [...rooms.entries()]
      .map(([roomId, nodes]) => this.room(roomId, nodes))
      .filter((r) => r !== null);
    out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return { rooms: out };
  }

  private room(roomId: string, nodes: readonly ActivityNode[]) {
    const live = nodes.filter((n) => LIVE.includes(n.status));
    const top = [...live].sort(
      (a, b) => a.depth - b.depth || b.created_at.getTime() - a.created_at.getTime(),
    )[0];
    if (!top) return null;
    const ids = new Set(nodes.map((n) => n.id));
    const approvals = this.approvals.filter((a) => ids.has(a.task_id));
    const now = this.updates
      .filter((u) => ids.has(u.task_id))
      .sort((a, b) => b.created_at.getTime() - a.created_at.getTime())[0];
    const doer =
      [...live].filter((n) => n.status === 'running').sort((a, b) => b.depth - a.depth)[0] ?? top;
    // 바로 아래 하위 작업은 다른 작업으로 맡긴 것도 센다
    const children = this.nodes.filter((n) => n.parent_id === top.id && n.status !== 'cancelled');
    const times = [
      ...nodes.map((n) => n.created_at),
      ...approvals.map((a) => a.created_at),
      ...(now ? [now.created_at] : []),
    ];
    return {
      roomId,
      state: approvals.length > 0 ? ('waiting' as const) : ('working' as const),
      taskId: top.id,
      title: top.title,
      agent: (doer.agent_id && this.agents.get(doer.agent_id)) || null,
      now: now ? { text: now.text, at: now.created_at.toISOString() } : null,
      plan: ProjectActivityView.plan(top.plan, children),
      approvals: approvals.map((a) => ({
        id: a.id,
        taskId: a.task_id,
        action: a.action,
        targetKind: a.target_kind,
        targetId: a.target_id,
        version: a.version,
        note: a.note,
        createdAt: a.created_at.toISOString(),
      })),
      updatedAt: new Date(Math.max(...times.map((t) => t.getTime()))).toISOString(),
    };
  }

  /** 계획의 단계 글과 바로 아래 하위 작업의 끝난 수 (단계마다 끝남 표시는 계획에 없다) */
  private static plan(raw: unknown, children: readonly ActivityNode[]) {
    const steps = (raw as { steps?: unknown } | null)?.steps;
    const list = Array.isArray(steps) ? steps.filter((s) => typeof s === 'string') : [];
    if (list.length === 0 && children.length === 0) return null;
    return {
      steps: list as string[],
      subDone: children.filter((n) => n.status === 'done').length,
      subTotal: children.length,
    };
  }
}
