import type { ChatRow, TaskRow } from '../task.tables';

/** 읽은 회차 한 줄: 회차 작업의 칸 + 회차 번호 · 답 (ChatReadQuery가 채운다) */
export type ChatReadTurnRow = Pick<TaskRow, 'instruction' | 'status' | 'created_at'> & {
  turn: number;
  answer: string;
};

/** chat_read의 답 (S1c): 대화의 회차 범위. 말 · 답은 8,000자씩 */
export class ChatReadView {
  constructor(
    private readonly chat: Pick<ChatRow, 'id' | 'title' | 'turns'>,
    private readonly turns: readonly ChatReadTurnRow[],
    private readonly nextTurn: number | null,
  ) {}

  toJSON() {
    return {
      chatId: this.chat.id,
      title: this.chat.title,
      lastTurn: this.chat.turns,
      turns: this.turns.map((t) => ({
        turn: t.turn,
        at: t.created_at,
        status: t.status,
        instruction: t.instruction,
        answer: t.answer,
      })),
      nextTurn: this.nextTurn,
    };
  }
}
