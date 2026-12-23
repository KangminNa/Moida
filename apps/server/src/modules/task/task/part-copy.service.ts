import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseService,
  Conflict,
  Database,
  HubFolders,
  NotFound,
  RuleViolation,
} from '../../platform';
import { PartCopies } from './part-copies';
import { PartCopy, type PartRow } from './part-copy.policy';
import { PartCopyRepository } from './part-copy.repository';
import { Task } from './task';
import type { TaskIdInput } from './task.input';
import { TaskStates } from './task-states.policy';

/** 앱이 알린 나눈 사본의 변화 (이벤트 hub.workspace.changed) */
export interface PartChange {
  readonly workspaceId: string;
  readonly taskId: string;
  readonly state: string;
  readonly merge: string | null;
  readonly files: readonly string[];
  readonly error: string | null;
}

// 나눈 일의 사본이 바뀐 뒤의 일 (O4a 2026-12-23, docs/허브.md 5s). 두 번 불려도 같다.
// 위 작업을 깨우는 것은 SubtaskService.settle: 여기서는 다시 볼 나눈 일을 돌려주고 처리기가 부른다
@Injectable()
export class PartCopyService extends BaseService {
  constructor(
    db: Database,
    private readonly folders: HubFolders,
  ) {
    super(db);
  }

  /** 준비되면 기다리던 일을 그 사본에서 시작하고, 만들지 못했으면 그 일을 실패로 끝내고, 합쳤으면 결과를 적는다 */
  async follow(spaceId: string, change: PartChange): Promise<readonly PartRow[]> {
    const path = await this.folders.copyPath(spaceId, change.workspaceId);
    return this.transaction(async (tx) => {
      const store = new PartCopyRepository(tx);
      const parentId = await store.parentOf(change.taskId);
      if (parentId === null || !(await store.lockById(parentId))) return [];
      const rows = await store.sharing(change.taskId, change.workspaceId);
      const mark = PartCopy.of(rows[0]?.payload);
      if (!mark) return [];
      const copies = new PartCopies(tx, this.folders);
      if (!mark.ready && change.state === 'failed') {
        const why = `사본을 만들지 못했어요: ${change.error ?? '까닭을 알 수 없어요'}`;
        for (const row of rows.filter((r) => r.status === Task.QUEUED)) {
          const task = await store.lockQueued(row.id);
          if (!task) continue;
          task.fail(why, new Date());
          await store.save(task);
        }
        return [];
      }
      if (!mark.ready && path !== null) await copies.mark(rows, (p) => PartCopy.placed(p, path));
      const { merge, files, error } = change;
      if (merge !== null && merge !== 'waiting' && merge !== 'checking')
        await copies.mark(rows, (p) => PartCopy.marked(p, merge, files, error));
      return rows.filter((r) => TaskStates.isFinished(r.status)).slice(0, 1);
    });
  }

  /**
   * 세션의 회차가 끝나거나 기다린다: 그동안 미룬 합치기를 다시 볼 나눈 일 (회차마다 하나).
   * 그 회차가 끝난 것이면 합치지 못한 것도 다시 본다 (Moda가 직접 합쳤을 수 있다)
   */
  async released(taskId: string, ended: boolean): Promise<{ rows: PartRow[]; again: boolean }[]> {
    return this.transaction(async (tx) => {
      const store = new PartCopyRepository(tx);
      const found: { rows: PartRow[]; again: boolean }[] = [];
      for (const turn of await store.partedTurns(taskId)) {
        const rows = await store.partRows(turn.id);
        const done = rows.filter((r) => TaskStates.isFinished(r.status));
        // 끝난 일마다 검증이 먼저 열리게 모두 본다 (SubtaskService.settle)
        if (done.length > 0) found.push({ rows: done, again: ended && turn.own });
      }
      return found;
    });
  }

  /** 다시 합치기 (웹, 관리자만). 충돌 · 실패 · 남김만, 세션이 쉬고 컴퓨터가 켜져 있을 때 */
  async gather(actor: Actor, { id: taskId }: TaskIdInput): Promise<Task> {
    actor.assertOwner();
    return this.transaction(async (tx) => {
      const store = new PartCopyRepository(tx);
      // 잠그는 순서는 늘 위 작업 → 나눈 일 (SubtaskService.settle과 같게)
      const parentId = await store.parentOf(taskId);
      if (parentId !== null) await store.lock(actor.requireSpace(), parentId);
      const task = await store.lock(actor.requireSpace(), taskId);
      const rows = await store.sharing(taskId);
      if (rows.length === 0) throw new NotFound('나눈 사본이 없는 일이에요');
      if (!PartCopy.stuck(rows[0]?.payload))
        throw new RuleViolation('다시 합칠 것이 없어요').because('nothing_to_gather');
      if (!this.folders.splits(rows[0]?.runs_on ?? ''))
        throw new Conflict('연결되지 않은 컴퓨터예요').because('offline');
      if (!(await new PartCopies(tx, this.folders).gather(rows, false)))
        throw new Conflict('이 세션이 일하는 중이에요. 끝난 뒤에 다시 합쳐 주세요').because(
          'workspace_busy',
        );
      return task;
    });
  }
}
