import type { TaskStatus } from '../task.tables';

/** 회원 대화의 줄 하나: 회차 · 덧붙인 말의 답(작업) 또는 덧붙인 말(소식) (RoomTalkRepository.lines) */
export interface TalkLineRow {
  /** turn: 회차(지시 = 회원의 말, 결과 = 답), reply: 덧붙인 말의 답(결과만), appended: 덧붙인 말 */
  kind: 'turn' | 'reply' | 'appended';
  text: string;
  status: TaskStatus | null;
  result: unknown;
  at: Date;
  /** 작업이 끝난 때 (답의 자리). 소식 · 끝나지 않은 작업은 null */
  done: Date | null;
}

/** 회원 대화의 한 줄: 회원의 말이나 Moda 에이전트의 답 */
interface TalkLine {
  from: 'member' | 'moda';
  text: string;
  at: string;
}

// 회원이 보는 대화 (작업장 W3c, docs/작업장.md 14.3): 말과 마지막 답, 지금 일하는지, 새 말을 받는지만.
// 검토 · 확인 · 하위 작업 · 실패의 까닭(내부 오류)은 보이지 않는다 (관리자의 콘솔에서 본다)
export class RoomTalkView {
  private static readonly BUSY = ['queued', 'running', 'waiting'];
  private static readonly FAILED = '답하지 못했어요';
  private static readonly CANCELLED = '취소했어요';

  constructor(
    private readonly chatId: string | null,
    private readonly rows: readonly TalkLineRow[],
    /** 새 말을 받지 않는 까닭 (workshop의 TalkGate: talk_closed · talk_no_engine · talk_budget). 받으면 null */
    private readonly closed: string | null,
  ) {}

  toJSON() {
    const lines: TalkLine[] = [];
    for (const row of this.rows) {
      if (row.kind !== 'reply') lines.push(RoomTalkView.line('member', row.text, row.at));
      const answer = row.kind === 'appended' ? null : RoomTalkView.answerOf(row);
      if (answer !== null && row.done) lines.push(RoomTalkView.line('moda', answer, row.done));
    }
    lines.sort((a, b) => a.at.localeCompare(b.at));
    const busy = this.rows.some((r) => r.status !== null && RoomTalkView.BUSY.includes(r.status));
    return { chatId: this.chatId, lines, busy, closed: this.closed };
  }

  private static answerOf(row: TalkLineRow): string | null {
    if (row.status === 'done') {
      const text = (row.result as { text?: unknown } | null)?.text;
      return typeof text === 'string' && text.trim() ? text : null;
    }
    if (row.status === 'failed') return RoomTalkView.FAILED;
    if (row.status === 'cancelled') return RoomTalkView.CANCELLED;
    return null;
  }

  private static line(from: TalkLine['from'], text: string, at: Date): TalkLine {
    return { from, text, at: at.toISOString() };
  }
}
