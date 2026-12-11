import { Injectable } from '@nestjs/common';
import type { BaseTool, ToolTextBody } from '../platform';
import texts from './calendar.tools.ko.json';
import { CalendarPutTool, CalendarTool } from './event/calendar-event.tool';

// calendar가 AI에게 여는 MCP 도구 목록 (캘린더 C3). 새 도구는 여기에만 더한다 (mcp 모듈은 모으기만 한다)
@Injectable()
export class CalendarTools {
  /** 도구 클래스: CalendarModule이 providers에 펼친다 */
  static readonly PROVIDERS = [CalendarTool, CalendarPutTool];

  readonly tools: readonly BaseTool[];
  /** 도구의 설명 · 칸 설명 (AI가 읽는 글) */
  readonly texts: Readonly<Record<string, ToolTextBody>> = texts;

  constructor(calendar: CalendarTool, put: CalendarPutTool) {
    this.tools = [calendar, put];
  }
}
