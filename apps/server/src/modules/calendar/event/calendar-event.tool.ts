import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { CalendarEvent } from './calendar-event';
import { CalendarRangeInput, PutEventInput } from './calendar-event.input';
import { CalendarEventQuery } from './calendar-event.query';
import { CalendarEventService } from './calendar-event.service';
import type { CalendarEventView, CalendarRangeView } from './calendar-event.view';

// 캘린더 MCP 도구 (캘린더 C3, 2026-12-11). 설명 · 칸 설명은 calendar.tools.ko.json에.
// Moda와 역할 에이전트가 쓴다. 지우기 도구는 없다 (사람만, 원칙 7)

/** calendar { from, to }: 기간의 일정 차례와 자동화 · 끝까지 모드의 시각 (GET api/calendar와 같은 모양) */
@Injectable()
export class CalendarTool extends BaseTool {
  readonly name = 'calendar';
  readonly scope = Actor.AGENT;
  readonly readOnly = true;
  readonly inputSchema = {
    properties: {
      from: { type: 'string', format: 'date-time' },
      to: { type: 'string', format: 'date-time' },
    },
    required: ['from', 'to'],
  };

  constructor(private readonly query: CalendarEventQuery) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<CalendarRangeView> {
    return this.query.forAgent(actor, CalendarRangeInput.from(raw));
  }
}

/** calendar_put: event_id가 없으면 만들기, 있으면 Moda가 만든 일정 고치기 (base_version) */
@Injectable()
export class CalendarPutTool extends BaseTool {
  readonly name = 'calendar_put';
  readonly scope = Actor.AGENT;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: {
      request_id: BaseTool.REQUEST_ID,
      event_id: { type: 'string', format: 'uuid' },
      base_version: { type: 'integer', minimum: 1 },
      title: { type: 'string', minLength: 1, maxLength: CalendarEvent.TITLE_MAX },
      starts_at: { type: 'string', format: 'date-time' },
      ends_at: { type: 'string', format: 'date-time' },
      all_day: { type: 'boolean' },
      time_zone: { type: 'string', maxLength: 64 },
      note: { type: 'string', maxLength: CalendarEvent.NOTE_MAX },
      repeat: {
        type: 'object',
        properties: {
          every: { type: 'string', enum: ['none', 'daily', 'weekly', 'monthly'] },
          weekdays: {
            type: 'array',
            maxItems: 7,
            items: { type: 'integer', minimum: 1, maximum: 7 },
          },
          until: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
        },
        required: ['every'],
      },
      remind_minutes: {
        type: 'array',
        maxItems: CalendarEvent.REMIND_COUNT,
        items: { type: 'integer', minimum: 0, maximum: CalendarEvent.REMIND_MAX },
      },
      project_id: { type: 'string', format: 'uuid' },
    },
    required: ['request_id'],
  };

  constructor(private readonly service: CalendarEventService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<CalendarEventView> {
    return this.service.put(actor, PutEventInput.fromTool(raw));
  }
}
