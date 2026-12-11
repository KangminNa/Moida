import { Body, Controller, Delete, Get, Param, Post, Res } from '@nestjs/common';
import { type Actor, CurrentActor, type HttpResponse, NotFound } from '../../platform';
import { CalendarEventQuery } from '../event/calendar-event.query';
import { CalendarFeedInput } from './calendar-setting.input';
import { CalendarSettingService } from './calendar-setting.service';
import type { CalendarFeedOpenedView, CalendarSettingView } from './calendar-setting.view';

// 폰 캘린더 구독 주소 (캘린더 C4, 2026-12-11). 만들기 · 끄기는 관리자만, 받기는 주소의 토큰으로 (폰 캘린더는 로그인하지 못한다)
@Controller('api/calendar/feed')
export class CalendarFeedController {
  constructor(
    private readonly service: CalendarSettingService,
    private readonly events: CalendarEventQuery,
  ) {}

  @Post()
  open(@CurrentActor() actor: Actor, @Body() body: unknown): Promise<CalendarFeedOpenedView> {
    return this.service.openFeed(actor, CalendarFeedInput.from(body));
  }

  @Delete()
  close(@CurrentActor() actor: Actor, @Body() body: unknown): Promise<CalendarSettingView> {
    return this.service.closeFeed(actor, CalendarFeedInput.from(body));
  }

  /** <토큰>.ics → text/calendar. 주소에 비밀이 있어 남이 기억하지 않게 private */
  @Get(':file')
  async ics(
    @CurrentActor() actor: Actor,
    @Param('file') file: string,
    @Res({ passthrough: true }) res: HttpResponse,
  ): Promise<string> {
    if (!file.endsWith('.ics')) throw new NotFound('없는 캘린더 주소예요');
    const text = await this.events.ics(actor, file.slice(0, -'.ics'.length), new Date());
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', 'inline; filename="moida.ics"');
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('Referrer-Policy', 'no-referrer');
    return text;
  }
}
