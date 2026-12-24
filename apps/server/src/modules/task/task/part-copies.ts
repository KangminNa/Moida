import type { HubFolders, Sql } from '../../platform';
import { ChatPlace } from '../chat/chat-place.policy';
import { PartCopy, type PartRow } from './part-copy.policy';
import { PartCopyRepository } from './part-copy.repository';
import type { Task } from './task';

// 나눈 일에 사본을 주고, 끝나면 모은다 (O4a 2026-12-23, docs/허브.md 5s). 부르는 쪽의 트랜잭션에서 쓴다 (위 작업을 잠근 뒤).
// 실제 git은 그 컴퓨터의 앱이 하고, 여기서는 hub에 이벤트로 청하고 어디까지 됐는지를 일의 payload.part에 적는다
export class PartCopies {
  static readonly ASKED = 'task.workspace.asked';
  static readonly GATHER = 'task.workspace.gather';
  static readonly CLOSE = 'task.workspace.close';
  private readonly rows: PartCopyRepository;

  constructor(
    tx: Sql,
    private readonly folders: HubFolders,
  ) {
    this.rows = new PartCopyRepository(tx);
  }

  /** 나눈 일을 넣는다. 세션이 사본에서 돌면 자기 사본을 준다. 같은 일이 이미 있으면 false */
  async insert(parentId: string, child: Task, now: Date): Promise<boolean> {
    const base = await this.rows.baseOf(parentId);
    const { runs_on: hubId, title, payload } = child.unsaved;
    // 검증 · 고치기는 그 일의 사본을 이어 쓴다 (PartCopy.handed)
    const shares = PartCopy.of(payload) !== null;
    if (base === null || shares || hubId !== base.hubId) return this.rows.insertOnce(child);
    // 옛 앱이거나 아직 알리지 않았으면 세션의 폴더에서 차례로. 꺼져 있으면 다시 붙을 때 사본을 만든다
    if (!(await this.folders.canSplit(base.hubId))) return this.rows.insertOnce(child);
    const copy = ChatPlace.copy(ChatPlace.HERE, now);
    child.declare((p) => ({ ...PartCopy.start(p, base, copy) }));
    if (!(await this.rows.insertOnce(child))) return false;
    const { chatId, source, workspaceId: parent } = base;
    await this.rows.tell(child.spaceId, PartCopies.ASKED, {
      chatId,
      title: title ?? '',
      workspaceId: copy.id,
      hubId,
      source,
      from: null,
      branch: copy.branch,
      fetch: false,
      repo: null,
      taskId: child.id,
      parentId: parent,
    });
    return true;
  }

  /** 나눈 일마다 위 작업이 보는 상태 (합치기 전이면 아직 끝나지 않은 것) */
  async standings(parentId: string): Promise<ReadonlyMap<string, string>> {
    const rows = await this.rows.partRows(parentId);
    return new Map(rows.map((r) => [r.id, PartCopy.standing(r)]));
  }

  /**
   * 다 끝난 사본을 모은다. 세션의 사본에서 일이 도는 동안은 미루고, 그 일이 끝나거나 기다리면 다시 온다 (PartCopyHandler).
   * 아직 합치기를 기다리는 일의 수를 준다: 그만큼 위 작업을 깨우지 않는다
   */
  async sweep(parentId: string, again: boolean): Promise<number> {
    const groups = new Map<string, PartRow[]>();
    for (const row of await this.rows.partRows(parentId)) {
      const id = PartCopy.of(row.payload)?.id ?? '';
      groups.set(id, [...(groups.get(id) ?? []), row]);
    }
    for (const rows of groups.values()) {
      const next = PartCopy.next(rows, again);
      if (next !== null) await this.gather(rows, next === 'check');
    }
    const left = [...(await this.standings(parentId)).values()];
    return left.filter((status) => status === 'gathering').length;
  }

  /** 사본 하나를 합치라고 청한다. 세션의 사본에서 일이 도는 중이면 하지 않고 false */
  async gather(rows: readonly PartRow[], check: boolean): Promise<boolean> {
    const mark = PartCopy.of(rows[0]?.payload);
    const first = rows[0];
    const hubId = first?.runs_on ?? null;
    if (!mark || !first || hubId === null) return false;
    await this.rows.lockFolders(hubId);
    if (await this.rows.working(hubId, mark.into)) return false;
    await this.mark(rows, (p) => PartCopy.marked(p, check ? 'checking' : 'waiting'));
    await this.rows.tell(first.space_id, PartCopies.GATHER, {
      workspaceId: mark.id,
      taskId: first.id,
      check,
    });
    return true;
  }

  /** 고르지 않은 후보의 사본을 치우라고 청한다 (O4b). 이미 청했으면 그대로 */
  async pass(row: PartRow): Promise<void> {
    const mark = PartCopy.of(row.payload);
    if (!mark || mark.merge !== null) return;
    await this.mark([row], (p) => PartCopy.passed(p));
    await this.rows.tell(row.space_id, PartCopies.CLOSE, { workspaceId: mark.id, taskId: row.id });
  }

  /** 사본 하나를 쓰는 일들의 payload를 함께 고친다 */
  async mark(
    rows: readonly PartRow[],
    next: (payload: Readonly<Record<string, unknown>>) => Record<string, unknown>,
  ): Promise<void> {
    for (const { id } of rows) {
      const task = await this.rows.lockById(id);
      if (!task) continue;
      task.declare(next);
      await this.rows.save(task);
    }
    const first = rows[0];
    if (first) await this.rows.signal(first.space_id, first.id);
  }
}
