import type {
  CalendarEventView,
  CalendarRangeView,
} from '../../../server/src/modules/calendar/event/calendar-event.view';
import type {
  CalendarFeedOpenedView,
  CalendarSettingView,
} from '../../../server/src/modules/calendar/setting/calendar-setting.view';

// 캘린더의 응답 모양 (캘린더 C1 · C2 · C4, 2026-12-11): 서버 view에서 그대로 가져온다

export type CalendarEvent = ReturnType<CalendarEventView['toJSON']>;
export type CalendarRange = ReturnType<CalendarRangeView['toJSON']>;
export type CalendarSetting = ReturnType<CalendarSettingView['toJSON']>;
export type CalendarFeedOpened = ReturnType<CalendarFeedOpenedView['toJSON']>;
