import { TableRepository } from '../../platform';
import { eventRevisions, events } from '../calendar.schema';
import type { EventRow } from '../calendar.tables';
import { CalendarEvent, type EventEditor } from './calendar-event';

// calendar.events ↔ CalendarEvent (캘린더 C1). 저장할 때마다 판 표(calendar.event_revisions, 추가만)에 지금 판을 한 줄
export class CalendarEventRepository extends TableRepository<EventRow, CalendarEvent> {
  protected readonly table = events;
  protected readonly noun = '일정';

  protected toEntity(row: EventRow): CalendarEvent {
    return CalendarEvent.restore(row);
  }

  /**
   * 같은 공간의 같은 requestId로 이미 만든 일정 (다시 보낸 만들기). 줄이 없을 수 있어 requestId마다 advisory 잠금을
   * 먼저 잡는다 (같은 요청 두 개가 겹쳐도 하나만 만든다)
   */
  async sent(spaceId: string, requestId: string): Promise<CalendarEvent | null> {
    await this
      .sql`SELECT pg_advisory_xact_lock(hashtextextended(${`calendar.events:${spaceId}:${requestId}`}, 0))`;
    return this.findOne({ space_id: spaceId, request_id: requestId });
  }

  /** 일정을 저장하고 지금 판을 판 표에 한 줄 더한다 (만들기 · 바뀐 고치기 · 지우기) */
  async keep(event: CalendarEvent, editor: EventEditor, now: Date): Promise<void> {
    const changed = event.isNew || Object.keys(event.unsaved).length > 0;
    await this.save(event);
    if (!changed) return;
    const revision = event.revisionRow(editor, now);
    // 표 인터페이스의 목록 칸은 읽기 전용이라 넣는 쪽 모양에 맞춰 복사한다
    await this.insertRows(eventRevisions, {
      ...revision,
      remind_minutes: [...revision.remind_minutes],
    });
  }

  /** 미리 알림을 보냈다고 적는다. 이미 적혀 있으면 false (두 번 돌아도 한 번만 알린다) */
  async markReminded(eventId: string, occursAt: Date, minutes: number): Promise<boolean> {
    const rows = await this.sql`
      INSERT INTO calendar.reminder_marks (event_id, occurs_at, minutes)
      VALUES (${eventId}, ${occursAt}, ${minutes})
      ON CONFLICT DO NOTHING RETURNING event_id`;
    return rows.length > 0;
  }
}
