import type { TaskStatus } from '../task.tables';

/** 작업 상태의 두 무리. 상태 목록을 손으로 다시 적지 않는다 (SQL은 `status = ANY(${[...TaskStates.OPEN]}::text[])`) */
export class TaskStates {
  /** 아직 끝나지 않은 상태 (대기 · 실행 · 기다림) */
  static readonly OPEN = ['queued', 'running', 'waiting'] as const satisfies readonly TaskStatus[];
  /** 끝난 상태: 결과가 있든 없든 (취소 포함. 결과를 낸 것만은 `Task.ended`) */
  static readonly FINISHED = [
    'done',
    'failed',
    'cancelled',
  ] as const satisfies readonly TaskStatus[];

  static isOpen(status: string | null): boolean {
    return (TaskStates.OPEN as readonly string[]).includes(status ?? '');
  }

  static isFinished(status: string | null): boolean {
    return (TaskStates.FINISHED as readonly string[]).includes(status ?? '');
  }
}
