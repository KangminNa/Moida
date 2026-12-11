'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import {
  addDays,
  dayKey,
  dayOf,
  linesByDay,
  monthGrid,
  spanOf,
  startOfDay,
  weekGrid,
} from '../../_calendar/calendar-days';
import { FEED_LABELS } from '../../_calendar/labels';
import { useCalendarRange, useCalendarSetting } from '../../_calendar/live';
import type { CalendarEvent } from '../../_calendar/types';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import { CalendarGrid } from './CalendarGrid';
import { type EventBody, EventForm } from './EventForm';
import './calendar.css';

const HREF = '/admin/calendar';
const CONFLICT = '이미 바뀐 일정이에요. 최신 내용을 다시 읽었어요';
/** 설정을 읽기 전의 미리 알림 기본값 (서버 기본값과 같다) */
const DEFAULT_REMIND = [10];

/** 주소의 칸: 보기 · 기준 날 · 추가하는 날 · 편집하는 일정 */
type Place = { week: boolean; at: string | null; day?: string | null; event?: string | null };

function hrefOf(p: Place): string {
  const q = new URLSearchParams();
  if (p.week) q.set('view', 'week');
  if (p.at) q.set('at', p.at);
  if (p.day) q.set('day', p.day);
  if (p.event) q.set('event', p.event);
  const text = q.toString();
  return text ? `${HREF}?${text}` : HREF;
}

// 캘린더 (C2, 2026-12-11): 내 일정과 자동화가 돌 시각 · 끝까지 모드가 끝나는 시각을 한 화면에.
// 날짜를 누르면 그날 일정 추가, 일정을 누르면 편집. 자동화 · 끝까지 모드는 흐린 줄이고 누르면 그 화면으로 간다.
// 날짜는 이 브라우저의 시간대로 묶고, 새 일정에도 이 시간대를 적는다
export function CalendarPanel({
  week,
  at,
  day,
  eventId,
}: {
  week: boolean;
  at: string | null;
  day: string | null;
  eventId: string | null;
}) {
  const router = useRouter();
  const anchor = dayOf(at) ?? startOfDay(new Date());
  const grid = week ? weekGrid(anchor) : monthGrid(anchor);
  const { from, to } = spanOf(grid);
  const range = useCalendarRange(from, to);
  const setting = useCalendarSetting();
  const save = useAction();
  const remove = useAction();
  /** 이 화면에서 연 칸이면 닫기는 뒤로, 주소로 바로 들어왔으면 바꿔치기 */
  const [openedHere, setOpenedHere] = useState(false);
  const lines = linesByDay(range.data, FEED_LABELS);
  const here: Place = { week, at };

  const move = (place: Place) => router.replace(hrefOf(place));
  const open = (place: Place) => {
    save.clear();
    setOpenedHere(true);
    router.push(hrefOf(place));
  };
  function close() {
    save.clear();
    if (openedHere) router.back();
    else router.replace(hrefOf(here));
    setOpenedHere(false);
  }
  const shift = (n: number) =>
    move({
      week,
      at: dayKey(
        week ? addDays(anchor, 7 * n) : new Date(anchor.getFullYear(), anchor.getMonth() + n, 1),
      ),
    });

  const editing: CalendarEvent | null = eventId
    ? (range.data?.events.find((e) => e.id === eventId) ?? null)
    : null;
  const newDay = dayOf(day);

  async function submit(body: EventBody, requestId: string) {
    const target = editing;
    const reply = await save.run(
      'save',
      () =>
        target
          ? api<CalendarEvent>('PATCH', `/api/calendar/events/${target.id}`, {
              ...body,
              version: target.version,
            })
          : api<CalendarEvent>('POST', '/api/calendar/events', { ...body, requestId }),
      {
        done: `${body.title} ${target ? '저장' : '추가'}`,
        reload: range.reload,
        conflict: CONFLICT,
      },
    );
    if (reply?.ok) close();
    return reply?.ok === true;
  }

  async function drop(target: CalendarEvent) {
    if (!window.confirm(`${target.title} 일정을 삭제할까요? 반복 일정이면 모든 차례가 사라져요`))
      return;
    const reply = await remove.run(
      target.id,
      () => api('DELETE', `/api/calendar/events/${target.id}`, { version: target.version }),
      { done: `${target.title} 삭제`, reload: range.reload, conflict: CONFLICT },
    );
    if (reply?.ok) close();
  }

  const title = week
    ? `${(grid[0] ?? anchor).getMonth() + 1}월 ${(grid[0] ?? anchor).getDate()}일 주`
    : `${anchor.getFullYear()}년 ${anchor.getMonth() + 1}월`;
  const formDay = newDay ?? anchor;
  const pastDay = formDay.getTime() < startOfDay(new Date()).getTime();

  return (
    <>
      <header className="page-head">
        <h1>캘린더</h1>
        <button
          type="button"
          className="cta small"
          onClick={() => open({ ...here, day: dayKey(startOfDay(new Date())) })}
        >
          일정 추가
        </button>
      </header>
      <div className="row calendar-head">
        <button type="button" className="ghost small" onClick={() => shift(-1)} aria-label="이전">
          ‹
        </button>
        <b>{title}</b>
        <button type="button" className="ghost small" onClick={() => shift(1)} aria-label="다음">
          ›
        </button>
        <button type="button" className="ghost small" onClick={() => move({ week, at: null })}>
          오늘
        </button>
        <div className="chips">
          <button
            type="button"
            className="chip"
            aria-pressed={!week}
            onClick={() => move({ week: false, at })}
          >
            달
          </button>
          <button
            type="button"
            className="chip"
            aria-pressed={week}
            onClick={() => move({ week: true, at })}
          >
            주
          </button>
        </div>
      </div>
      {(range.error ?? remove.problem) && <p className="error">{range.error ?? remove.problem}</p>}
      {eventId && !editing && range.data && (
        <p className="note">
          보이는 기간에 없는 일정이에요 ·{' '}
          <button type="button" className="ghost small" onClick={close}>
            닫기
          </button>
        </p>
      )}
      {(newDay || editing) && (
        <>
          <EventForm
            key={editing ? `${editing.id}:${editing.version}` : `new:${day}`}
            event={editing}
            day={formDay}
            defaultRemind={setting.data?.defaultRemind ?? DEFAULT_REMIND}
            busy={save.busy !== null || remove.busy !== null}
            problem={save.problem}
            onSubmit={submit}
            onEdit={save.clear}
            onClose={close}
            onRemove={editing ? () => void drop(editing) : null}
          />
          {!editing && !pastDay && (
            <small className="note">
              일정 대신 이날 Moda에게 맡길 일이면{' '}
              <Link href={`/admin/schedules?on=${dayKey(formDay)}`}>자동화로 등록</Link>
            </small>
          )}
        </>
      )}
      {range.data === null && !range.error && <p className="label-mono loading">불러오는 중…</p>}
      <CalendarGrid
        days={grid}
        lines={lines}
        month={week ? null : anchor.getMonth()}
        week={week}
        onDay={(d) => open({ ...here, day: dayKey(d) })}
        onMore={(d) => move({ week: true, at: dayKey(d) })}
        onEvent={(id) => open({ ...here, event: id })}
      />
      <small className="note">
        흐린 줄은 자동화가 돌 시각 · 끝까지 모드가 끝나는 시각이에요. 미리 알림 · 아침 알림은{' '}
        <Link href="/admin/notices">설정 › 알림</Link>
      </small>
    </>
  );
}
