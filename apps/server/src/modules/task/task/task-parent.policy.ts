import type { TaskRow } from '../task.tables';
import { DelegationPolicy } from './delegation.policy';
import { Task } from './task';

/**
 * 다른 모듈이 요청한 일(task.task.requested의 parentId)을 요청한 작업 아래에 붙인다 (2026-12-07, 코드작업.md 9f).
 * Moda가 연 코드 작업이 Moda의 일 아래에 붙어야 그 일의 대화로 진행 · 머지 승인이 오고, 끝나면 Moda가 결과를 받는다.
 * 같은 공간의 끝나지 않은 작업이고 깊이 한도 안일 때만 붙이고, 아니면 지금처럼 따로 연다 (막지 않는다)
 */
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳. TaskService가 쓴다
export class TaskParent {
  private static readonly OPEN: readonly string[] = [Task.QUEUED, Task.RUNNING, Task.WAITING];

  static fields(
    spaceId: string,
    parent: Pick<TaskRow, 'id' | 'space_id' | 'status' | 'depth'> | null,
  ): { parent_id?: string; depth?: number } {
    if (parent === null || parent.space_id !== spaceId) return {};
    if (!TaskParent.OPEN.includes(parent.status)) return {};
    if (parent.depth + 1 > DelegationPolicy.DEPTH_MAX) return {};
    return { parent_id: parent.id, depth: parent.depth + 1 };
  }

  /** 요청한 작업이 이 일을 기다리는가 (parentWaits, 2026-12-07): 붙였고 지금 돌고 있을 때만 */
  static waits(
    parent: Pick<TaskRow, 'id' | 'status'> | null,
    under: { parent_id?: string },
    parentWaits: boolean,
  ): parent is Pick<TaskRow, 'id' | 'status'> {
    return (
      parentWaits &&
      parent !== null &&
      under.parent_id === parent.id &&
      parent.status === Task.RUNNING
    );
  }
}
