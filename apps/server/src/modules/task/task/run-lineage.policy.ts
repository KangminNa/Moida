import type { TaskRow, TaskRunNew, TaskRunRow } from '../task.tables';
import { TaskKinds } from './task-kinds';

// 세션 키 (기획서 결정 2026-11-17 "CLI 세션은 세션 키마다 재개한다"). 서버의 작업 세션 기록은 2026-12-09에 지웠다.
// 세션 키: 같은 키의 실행이 CLI 세션을 이어 받는다 (재개는 러너가 자기 컴퓨터에서 한다).
//   대화의 일(회차 · 덧붙인 말의 답 · 검토 · 다시 맡김)은 chat:<대화>:<에이전트>,
//   나머지(하위 작업 포함)는 task:<작업>. 하위 작업이 끝나 깨어난 위 작업은 같은 작업이라 같은 키다.
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳. JobService · TaskRepository가 쓴다
export class RunLineage {
  /** 세션 키. 에이전트 없는 일은 null */
  static of(task: TaskRow): string | null {
    if (TaskKinds.AGENTLESS.includes(task.kind)) return null;
    const chat = RunLineage.chatOf(task);
    if (chat !== null && task.agent_id !== null) return `chat:${chat}:${task.agent_id}`;
    return `task:${task.id}`;
  }

  /**
   * 러너가 CLI 세션 파일을 남겨도 되는 일인가. 브라우저 일(로그인된 화면이 세션에 남는다, 개인정보 규칙 ③)과
   * 샌드박스 일(일마다 지우는 칸)은 남기지 않고 늘 새로 시작한다
   */
  static keeps(kind: string): boolean {
    return kind !== 'browse' && !TaskKinds.SANDBOXED.includes(kind);
  }

  /**
   * 재개할 CLI 세션 id: 같은 키의 바로 앞 실행(before)이 같은 러너 · 같은 에이전트 · 같은 설정 판이고 CLI 세션 id를 남겼으며,
   * 이번 일이 세션 파일을 남기는 일일 때만. 러너는 세션 파일이 있고 앞 실행이 잘 끝났을 때만 실제로 재개한다
   */
  static resumeOf(run: TaskRunNew, before: TaskRunRow | null, keeps: boolean): string | null {
    if (!keeps || before === null || before.cli_session === null) return null;
    const same =
      before.runner_id === run.runner_id &&
      before.agent_id === run.agent_id &&
      before.agent_revision === run.agent_revision;
    return same ? before.cli_session : null;
  }

  /** 대화의 일이면 그 대화 (payload.chat.chatId: 회차 · 덧붙인 말의 답 · 검토. 하위 작업에는 없다) */
  private static chatOf(task: TaskRow): string | null {
    const payload = (task.payload ?? {}) as Readonly<Record<string, unknown>>;
    const chat = (payload.chat ?? {}) as Readonly<Record<string, unknown>>;
    return typeof chat.chatId === 'string' && chat.chatId !== '' ? chat.chatId : null;
  }
}
