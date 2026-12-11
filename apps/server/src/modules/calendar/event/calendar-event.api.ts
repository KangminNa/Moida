import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import {
  CalendarRangeInput,
  CreateEventInput,
  RemoveEventInput,
  UpdateEventInput,
} from './calendar-event.input';
import { CalendarEventQuery } from './calendar-event.query';
import { CalendarEventService } from './calendar-event.service';
import type { CalendarEventView, CalendarRangeView } from './calendar-event.view';

// 캘린더 API (캘린더 C1 2026-12-11, 관리자만). Input 만들기 → Service·Query 메서드 하나 → View
@Controller('api/calendar')
export class CalendarController {
  constructor(private readonly query: CalendarEventQuery) {}

  @Get()
  range(@CurrentActor() actor: Actor, @Query() query: unknown): Promise<CalendarRangeView> {
    return this.query.range(actor, CalendarRangeInput.from(query));
  }
}

@Controller('api/calendar/events')
export class CalendarEventController {
  constructor(private readonly service: CalendarEventService) {}

  @Post()
  create(@CurrentActor() actor: Actor, @Body() body: unknown): Promise<CalendarEventView> {
    return this.service.create(actor, CreateEventInput.from(body));
  }

  @Patch(':id')
  update(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<CalendarEventView> {
    return this.service.update(actor, UpdateEventInput.from(id, body));
  }

  @Delete(':id')
  remove(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<CalendarEventView> {
    return this.service.remove(actor, RemoveEventInput.from(id, body));
  }
}
