import { Injectable } from '@nestjs/common';
import { type Actor, Database, EntityService, type Sql } from '../../platform';
import { CalendarSettingQuery } from '../setting/calendar-setting.query';
import { CalendarEvent } from './calendar-event';
import type { CreateEventInput, RemoveEventInput, UpdateEventInput } from './calendar-event.input';
import { CalendarEventRepository } from './calendar-event.repository';
import type { CalendarEventView } from './calendar-event.view';

// 일정 쓰기 (캘린더 C1, 2026-12-11). 콘솔은 관리자만 (Moda의 MCP calendar_put은 C3에서 같은 엔티티 규칙으로).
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
  async create(actor: Actor, req: CreateEventInput): Promise<CalendarEventView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const remind = await this.settings.defaultRemind(actor);
    return this.transaction(async (tx) => {
      const now = new Date();
      const repo = this.store(tx);
      const sent = await repo.sent(spaceId, req.requestId);
      if (sent) {
        sent.assertResent(req.fields);
        return sent.view();
      }
      const event = CalendarEvent.open(
        spaceId,
        req.requestId,
        req.fields,
        CalendarEvent.OWNER,
        remind,
        now,
      );
      await repo.keep(event, CalendarEvent.OWNER, now);
      return event.view();
    });
  }

  /** 고친다 (본 version) */
  update(actor: Actor, req: UpdateEventInput): Promise<CalendarEventView> {
    return this.write(actor, req, (event, now) =>
      event.edit(req.changes, CalendarEvent.OWNER, now),
    );
  }

  /** 지운다 (휴지통, 판은 남는다). 관리자만 */
  remove(actor: Actor, req: RemoveEventInput): Promise<CalendarEventView> {
    return this.write(actor, req, (event, now) => event.remove(now));
  }

  private async write(
    actor: Actor,
    target: { id: string; version: number },
    apply: (event: CalendarEvent, now: Date) => void,
  ): Promise<CalendarEventView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    return this.transaction(async (tx) => {
      const now = new Date();
      const repo = this.store(tx);
      const event = await repo.lock(spaceId, target.id);
      event.assertVersion(target.version);
      apply(event, now);
      await repo.keep(event, CalendarEvent.OWNER, now);
      return event.view();
    });
  }
}
