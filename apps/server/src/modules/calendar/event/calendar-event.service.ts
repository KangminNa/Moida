import { Injectable } from '@nestjs/common';
import {
  type Actor,
  AgentActor,
  Database,
  EntityService,
  Notices,
  type Sql,
  type Unchecked,
} from '../../platform';
import type { EventRow } from '../calendar.tables';
import { CalendarNotices } from '../notice/calendar-notices';
import { CalendarSettingQuery } from '../setting/calendar-setting.query';
import { CalendarEvent, type EventEditor } from './calendar-event';
import type {
  CreateEventInput,
  PutEventInput,
  RemoveEventInput,
  UpdateEventInput,
} from './calendar-event.input';
import { CalendarEventRepository } from './calendar-event.repository';
import type { CalendarEventView } from './calendar-event.view';

// 일정 쓰기 (캘린더 C1, 2026-12-11). 콘솔은 관리자, MCP calendar_put(C3)은 에이전트 (같은 엔티티 규칙, Moda는 자기가 만든 것만 고친다).
// 쓸 때마다 판 표에 한 줄이 쌓인다 (CalendarEventRepository.keep)
@Injectable()
export class CalendarEventService extends EntityService<CalendarEvent> {
  constructor(
    db: Database,
    private readonly settings: CalendarSettingQuery,
  ) {
    super(db);
  }

  protected store(tx: Sql): CalendarEventRepository {
    return new CalendarEventRepository(tx);
  }

  /** 만든다. 같은 requestId는 처음 만든 것 (제목 · 시작이 다르면 409) */
  create(actor: Actor, req: CreateEventInput): Promise<CalendarEventView> {
    actor.assertOwner();
    return this.open(actor, actor.requireSpace(), req.requestId, req.fields, CalendarEvent.OWNER);
  }

  /**
   * MCP calendar_put (C3): event_id가 없으면 만들기(관리자에게 기록 알림 한 줄), 있으면 고치기(base_version).
   * 관리자가 만든 일정은 403 owner_event. 지우기는 없다 (사람만)
   */
  put(actor: Actor, req: PutEventInput): Promise<CalendarEventView> {
    const agent = AgentActor.require(actor);
    const editor = CalendarEvent.moda(agent.taskId);
    if (req.target === null)
      return this.open(actor, agent.spaceId, req.requestId, req.fields, editor);
    return this.write(agent.spaceId, req.target, editor, (event, now) =>
      event.edit(req.fields, editor, now),
    );
  }

  private async open(
    actor: Actor,
    spaceId: string,
    requestId: string,
    fields: Partial<Unchecked<EventRow>>,
    editor: EventEditor,
  ): Promise<CalendarEventView> {
    const remind = await this.settings.defaultRemind(actor);
    return this.transaction(async (tx) => {
      const now = new Date();
      const repo = this.store(tx);
      const sent = await repo.sent(spaceId, requestId);
      if (sent) {
        sent.assertResent(fields);
        return sent.view();
      }
      const event = CalendarEvent.open(spaceId, requestId, fields, editor, remind, now);
      await repo.keep(event, editor, now);
      const view = event.view();
      if (editor.by === 'moda')
        await new Notices(tx).post(CalendarNotices.madeByModa(spaceId, view));
      return view;
    });
  }

  /** 고친다 (본 version) */
  update(actor: Actor, req: UpdateEventInput): Promise<CalendarEventView> {
    actor.assertOwner();
    return this.write(actor.requireSpace(), req, CalendarEvent.OWNER, (event, now) =>
      event.edit(req.changes, CalendarEvent.OWNER, now),
    );
  }

  /** 지운다 (휴지통, 판은 남는다). 관리자만 */
  remove(actor: Actor, req: RemoveEventInput): Promise<CalendarEventView> {
    actor.assertOwner();
    return this.write(actor.requireSpace(), req, CalendarEvent.OWNER, (event, now) =>
      event.remove(now),
    );
  }

  /** 권한을 본 뒤에만 부른다 */
  private async write(
    spaceId: string,
    target: { id: string; version: number },
    editor: EventEditor,
    apply: (event: CalendarEvent, now: Date) => void,
  ): Promise<CalendarEventView> {
    return this.transaction(async (tx) => {
      const now = new Date();
      const repo = this.store(tx);
      const event = await repo.lock(spaceId, target.id);
      event.assertVersion(target.version);
      apply(event, now);
      await repo.keep(event, editor, now);
      return event.view();
    });
  }
}
