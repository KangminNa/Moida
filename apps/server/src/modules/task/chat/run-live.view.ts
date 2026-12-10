import type { AgentRow, TaskRow } from '../task.tables';

/** 지금 도는 일 하나의 실시간 모습 (run_live, 2026-12-10). 표 행이 아니라 러너가 보낸 것을 서버 메모리에만 둔다 */
export type RunLiveRow = Pick<TaskRow, 'id' | 'agent_id'> &
  Pick<AgentRow, 'name'> & {
    text: string;
    thinking: string;
    doing: string;
    at: Date;
  };

/** 대화의 실시간 보기 (GET api/chats/:id/live): 그 대화에서 도는 일마다 쓰는 중인 답 · 생각 · 하는 일 */
export class ChatLiveView {
  constructor(private readonly rows: readonly RunLiveRow[]) {}

  toJSON() {
    return {
      tasks: this.rows.map((r) => ({
        taskId: r.id,
        agentId: r.agent_id,
        agentName: r.name,
        /** 쓰는 중인 답 (마지막 회차의 답이 아직 없을 때만 보인다) */
        text: r.text,
        /** 생각 (접어서 보인다) */
        thinking: r.thinking,
        /** 지금 하는 일 한 줄 ("파일 읽는 중" 같은) */
        doing: r.doing,
        at: r.at.toISOString(),
      })),
    };
  }
}

/** run_live의 답. kept가 false면 놓지 않았다: 바뀐 것이 없거나, chat이 false면 대화의 일이 아니다(러너는 그만 보낸다) */
export class RunLiveKeptView {
  constructor(
    private readonly kept: boolean,
    private readonly chat: boolean,
  ) {}

  toJSON() {
    return { kept: this.kept, chat: this.chat };
  }
}
