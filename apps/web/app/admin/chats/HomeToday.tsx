'use client';

import Link from 'next/link';
import { addDays, clock, dayKey, linesByDay, startOfDay } from '../../_calendar/calendar-days';
import { FEED_LABELS } from '../../_calendar/labels';
import { useCalendarRange } from '../../_calendar/live';
import { CALENDAR_HREF } from '../menu';

/** 카드에 보이는 줄 (나머지는 "N개 더") */
const SHOWN = 3;

// 첫 화면의 "오늘" 카드 (캘린더 C2, 2026-12-11): 오늘 일정 · 자동화 · 끝까지 모드를 시각 순으로 세 줄.
// 누르면 캘린더의 오늘, 일정은 그 일정의 편집, 자동화 · 끝까지 모드는 그 화면으로 간다
export function HomeToday() {
  const today = startOfDay(new Date());
  const range = useCalendarRange(today, addDays(today, 1));
  const lines = linesByDay(range.data, FEED_LABELS).get(dayKey(today)) ?? [];

  return (
    <section className="home-section" aria-labelledby="home-today-title">
      <header className="home-section-head">
        <h2 id="home-today-title">오늘</h2>
        <Link href={CALENDAR_HREF}>캘린더</Link>
      </header>
      {range.error && <p className="error">{range.error}</p>}
      {range.data === null ? (
        !range.error && <p className="label-mono loading">불러오는 중…</p>
      ) : lines.length === 0 ? (
        <p className="rows-empty">오늘 일정 없음</p>
      ) : (
        <ul className="home-chats">
          {lines.slice(0, SHOWN).map((line) => (
            <li key={line.key}>
              <Link
                href={
                  line.eventId
                    ? `${CALENDAR_HREF}?event=${line.eventId}`
                    : (line.href ?? CALENDAR_HREF)
                }
              >
                <span className="home-chat-main">
                  <b className="clamp-1">{line.title}</b>
                  {line.label && <small>{line.label}</small>}
                </span>
                <time>{line.at ? clock(line.at) : '하루 종일'}</time>
              </Link>
            </li>
          ))}
          {lines.length > SHOWN && (
            <li>
              <Link href={CALENDAR_HREF}>
                <small className="note">{lines.length - SHOWN}개 더</small>
              </Link>
            </li>
          )}
        </ul>
      )}
    </section>
  );
}
