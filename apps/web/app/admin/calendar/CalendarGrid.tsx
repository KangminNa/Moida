'use client';

import Link from 'next/link';
import { clock, type DayLine, dayKey, startOfDay } from '../../_calendar/calendar-days';
import { WEEKDAYS } from '../../_calendar/labels';

/** 달 칸 하나에 보이는 줄. 넘으면 "+N" (주 보기는 모두) */
const PER_DAY = 3;

/** 줄 하나: 일정은 누르면 편집, 자동화 · 끝까지 모드는 그 화면으로 (흐린 색) */
function LineItem({ line, onEvent }: { line: DayLine; onEvent: (id: string) => void }) {
  const text = `${line.at ? `${clock(line.at)} ` : ''}${line.label ? `${line.label} ` : ''}${line.title}`;
  if (line.eventId) {
    const id = line.eventId;
    return (
      <button
        type="button"
        className={`calendar-line event${line.at ? '' : ' allday'}`}
        onClick={() => onEvent(id)}
      >
        {text}
      </button>
    );
  }
  return line.href ? (
    <Link href={line.href} className="calendar-line feed">
      {text}
    </Link>
  ) : (
    <span className="calendar-line feed">{text}</span>
  );
}

// 캘린더 칸 (캘린더 C2, 2026-12-11): 달 보기는 6주 표, 주 보기는 7일 세로 줄. 날짜를 누르면 그날 일정 추가
export function CalendarGrid({
  days,
  lines,
  month,
  week,
  onDay,
  onMore,
  onEvent,
}: {
  days: readonly Date[];
  lines: Map<string, DayLine[]>;
  /** 달 보기의 달 (다른 달의 날은 흐리게). 주 보기면 null */
  month: number | null;
  week: boolean;
  onDay: (day: Date) => void;
  /** 달 칸에 다 못 보인 날: 그 주를 본다 */
  onMore: (day: Date) => void;
  onEvent: (id: string) => void;
}) {
  const today = startOfDay(new Date()).getTime();
  const cell = (day: Date) => {
    const list = lines.get(dayKey(day)) ?? [];
    const shown = week ? list : list.slice(0, PER_DAY);
    const other = month !== null && day.getMonth() !== month;
    return (
      <div
        key={day.toISOString()}
        className={`calendar-day${other ? ' other' : ''}${day.getTime() === today ? ' today' : ''}`}
      >
        <button
          type="button"
          className="calendar-date"
          title="이날 일정 추가"
          onClick={() => onDay(day)}
        >
          {week ? `${WEEKDAYS[(day.getDay() + 6) % 7]} ${day.getDate()}` : day.getDate()}
        </button>
        {shown.map((line) => (
          <LineItem key={line.key} line={line} onEvent={onEvent} />
        ))}
        {list.length > shown.length && (
          <button type="button" className="note calendar-more" onClick={() => onMore(day)}>
            +{list.length - shown.length}개 더
          </button>
        )}
      </div>
    );
  };

  return (
    <div className={week ? 'calendar-week' : 'calendar-month'}>
      {!week &&
        WEEKDAYS.map((w) => (
          <span key={w} className="calendar-weekday">
            {w}
          </span>
        ))}
      {days.map(cell)}
    </div>
  );
}
