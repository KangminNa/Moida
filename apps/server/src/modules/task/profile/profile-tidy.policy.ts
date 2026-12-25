import { TaskStates } from '../task/task-states.policy';
import type { ProfileNoteRow, TaskRow } from '../task.tables';

/** 정리에 싣는 관리자의 메시지 한 줄 (대화 회차의 지시) */
export interface OwnerMessage {
  instruction: string;
  created_at: Date;
}

// 기록 정리 (Moida 2 S4b, docs/운영.md 7장 "하루 한 번 기록 에이전트가 정리"): 지난 정리 뒤로 관리자가 대화에 쓴 메시지가
// MIN_MESSAGES개 쌓이고 열린 정리 일이 없으면 기록 에이전트에게 일 하나를 맡긴다 (공간 · 날마다 하나, 낮은 우선순위).
// 기록 에이전트는 그 메시지에서 앞으로도 지킬 사실을 골라 propose_setting profile로 제안하고, 관리자가 승인해야 바뀐다 (원칙 3). 상태 없음
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳. ProfileTidyHandler와 ProfileNoteQuery가 쓴다
export class ProfileTidy {
  static readonly MIN_MESSAGES = 5;
  static readonly MESSAGES_MAX = 30;
  private static readonly MESSAGE_TEXT = 500;
  /** 일의 지시 한도 (CreateTaskInput) */
  static readonly INSTRUCTION_MAX = 20_000;
  /** 지시문 틀의 글을 뺀, 메시지와 기록이 함께 쓰는 몫과 그 가운데 기록의 몫 */
  private static readonly TEXT_MAX = 17_000;
  private static readonly NOTES_MAX = 8_000;
  static readonly PREFIX = 'profile-tidy:';
  static readonly TITLE = '나에 대한 기록 정리';
  /** 배우기(-5) · 스킬 점검(-6)보다 뒤 */
  static readonly PRIORITY = -7;

  /** 시작할 때인가: 열린 정리 일이 없고 그 뒤로 메시지가 MIN_MESSAGES개 이상 */
  static due(last: Pick<TaskRow, 'status'> | null, messages: number): boolean {
    if (last !== null && TaskStates.isOpen(last.status)) return false;
    return messages >= ProfileTidy.MIN_MESSAGES;
  }

  /** 공간 · 날(UTC)마다 일 하나 */
  static requestId(spaceId: string, now: Date): string {
    return `${ProfileTidy.PREFIX}${spaceId}:${now.toISOString().slice(0, 10)}`;
  }

  /** 지시문 틀 profile-tidy의 자리: 관리자의 메시지(오래된 것부터)와 지금 기록 (id · 블록 · 확정/추정 · 쓴 쪽). 많으면 메시지마다 짧게, 기록은 앞에서부터 */
  static fields(
    messages: readonly OwnerMessage[],
    notes: readonly ProfileNoteRow[],
  ): Record<string, string | number | null> {
    const lines = ProfileTidy.noteLines(notes);
    const each = Math.floor((ProfileTidy.TEXT_MAX - lines.length) / Math.max(1, messages.length));
    const long = Math.min(ProfileTidy.MESSAGE_TEXT, each - 16);
    return {
      count: messages.length,
      messages: [...messages]
        .reverse()
        .map((m) => {
          const text = m.instruction.replace(/\s+/g, ' ').trim().slice(0, long);
          return `- [${m.created_at.toISOString().slice(0, 10)}] ${text}`;
        })
        .join('\n'),
      notes: lines || null,
    };
  }

  private static noteLines(notes: readonly ProfileNoteRow[]): string {
    let text = '';
    for (const n of notes) {
      const line = `- (id ${n.id}, ${n.block}, ${n.certainty}, ${n.written_by}) ${n.body}`;
      if (text.length + line.length > ProfileTidy.NOTES_MAX) break;
      text += text ? `\n${line}` : line;
    }
    return text;
  }
}
