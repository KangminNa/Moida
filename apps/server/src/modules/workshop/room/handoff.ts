import { BaseEntity, DomainEvent, RuleViolation, TableEntity } from '../../platform';
import type { HandoffByKind, HandoffNew, HandoffRow, RoomRow } from '../workshop.tables';
import { HandoffSavedView } from './handoff.view';

/** 넘기는 쪽 · 받는 쪽 작업에서 보는 칸 */
type HandoffEnd = Pick<RoomRow, 'id' | 'project_id' | 'state'>;

// 넘김 한 줄 (workshop.handoffs, H 넘겨주기, docs/작업장.md 18장): 작업의 결과물 판 하나를 같은 프로젝트의 다른 작업에.
// 추가만 한다 (원칙 2, 트리거). 받은 쪽은 읽기만 한다 (H-D5)
export class Handoff extends TableEntity<HandoffRow, HandoffNew> {
  /** 받은 작업에 새로 넘어옴 (알림 묶음) */
  static readonly HANDED = 'workshop.room.handed';
  static readonly NOTE_MAX = 500;

  /** 새 넘김. 같은 프로젝트 · 보관하지 않은 작업끼리만 (H-D2) */
  static open(
    fields: { spaceId: string; requestId: string; versionId: string; note: string | null },
    from: HandoffEnd,
    to: HandoffEnd,
    by: [HandoffByKind, string | null],
    now: Date,
  ): Handoff {
    if (from.id === to.id)
      throw new RuleViolation('같은 작업에는 넘기지 않아요').because('handoff_self');
    if (from.project_id === null || from.project_id !== to.project_id)
      throw new RuleViolation('같은 프로젝트의 작업끼리만 넘겨요').because('handoff_project');
    if (from.state === 'archived' || to.state === 'archived')
      throw new RuleViolation('보관한 작업은 넘기지도 받지도 않아요').because('handoff_archived');
    const note = fields.note?.replace(/\s+/g, ' ').trim() ?? '';
    if (note.length > Handoff.NOTE_MAX)
      throw new RuleViolation(`메모는 ${Handoff.NOTE_MAX}자까지예요`).because('handoff_note');
    const handoff = new Handoff(
      {
        id: BaseEntity.newId(),
        space_id: fields.spaceId,
        from_room_id: from.id,
        to_room_id: to.id,
        item_version_id: fields.versionId,
        note: note || null,
        by_kind: by[0],
        by_id: by[1],
        request_id: fields.requestId,
        created_at: now,
      },
      true,
    );
    handoff.record(
      new DomainEvent(Handoff.HANDED, 1, fields.spaceId, {
        handoffId: handoff.id,
        roomId: to.id,
        fromRoomId: from.id,
        byKind: by[0],
      }),
    );
    return handoff;
  }

  static restore(row: HandoffRow): Handoff {
    return new Handoff(row);
  }

  view(): HandoffSavedView {
    return new HandoffSavedView(this.row);
  }
}
