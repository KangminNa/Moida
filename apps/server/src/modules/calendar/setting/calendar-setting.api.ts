import { Body, Controller, Get, Put } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import { SaveCalendarSettingInput } from './calendar-setting.input';
import { CalendarSettingQuery } from './calendar-setting.query';
import { CalendarSettingService } from './calendar-setting.service';
import type { CalendarSettingView } from './calendar-setting.view';

// 캘린더 설정 API (캘린더 C1, 관리자만): 아침 알림 시각 · 미리 알림 기본값 · 시간대
@Controller('api/calendar/settings')
export class CalendarSettingController {
  constructor(
    private readonly query: CalendarSettingQuery,
    private readonly service: CalendarSettingService,
  ) {}

  @Get()
  get(@CurrentActor() actor: Actor): Promise<CalendarSettingView> {
    return this.query.get(actor);
  }

  @Put()
  save(@CurrentActor() actor: Actor, @Body() body: unknown): Promise<CalendarSettingView> {
    return this.service.save(actor, SaveCalendarSettingInput.from(body));
  }
}
