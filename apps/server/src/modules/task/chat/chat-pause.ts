import { BaseEntity, DomainEvent, TableEntity } from '../../platform';
import type { ChatPauseEndedHow, ChatPauseNew, ChatPauseRow } from '../task.tables';

// 대화 멈춤 한 구간 (task.chat_pauses, 2026-12-09 사용자 "작업을 중간에 멈출 수 있게"). 열린 구간은 대화마다 하나 (DB 유일 인덱스).
// 멈춘 동안 그 대화의 일은 빌려주지 않는다 (JobService → TaskRepository.lockNext). 요청 시간은 멈춘 동안에도 흘러
// 시간이 넘으면 서버가 지금처럼 끝내고(ChatWithdraw) 구간은 stopped로 닫힌다
export class ChatPause extends TableEntity<ChatPauseRow, ChatPauseNew> {
  static readonly PAUSED = 'task.chat.paused';

  static open(spaceId: string, chatId: string, now: Date): ChatPause {
    return new ChatPause(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        chat_id: chatId,
        started_at: now,
        ended_at: null,
        ended_how: null,
      },
      true,
    );
  }

  static restore(row: ChatPauseRow): ChatPause {
    return new ChatPause(row);
  }

  /** 도는 중이 아니라 상태가 그대로인 일(하위 작업 · 승인을 기다림)도 손을 놓았다고 알린다: 맡긴 컴퓨터 작업이 함께 멈춘다 */
  letGo(taskId: string): void {
    const { space_id, chat_id } = this.row;
    this.record(new DomainEvent(ChatPause.PAUSED, 1, space_id, { chatId: chat_id, taskId }));
  }

  /** 구간을 닫는다: 이어서 하기(resumed) · 끝남(stopped). 이미 닫혔으면 그대로 */
  end(how: ChatPauseEndedHow, now: Date): void {
    if (this.row.ended_at !== null) return;
    this.put('ended_at', now);
    this.put('ended_how', how);
  }
}
