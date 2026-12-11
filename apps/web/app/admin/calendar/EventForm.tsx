'use client';

import { type FormEvent, useId, useRef, useState } from 'react';
import { addDays, dayKey, dayOf, joinDayTime, timeKey } from '../../_calendar/calendar-days';
import {
  REMIND_CHOICES,
  REMIND_MAX,
  REPEAT_LABELS,
  remindText,
  repeatOf,
  WEEKDAYS,
} from '../../_calendar/labels';
import type { CalendarEvent } from '../../_calendar/types';
import { SaveButton } from '../../_ui/SaveButton';

/** 저장할 때 보내는 본문 (POST · PATCH /api/calendar/events). 만들기의 requestId와 고치기의 version은 패널이 붙인다 */
export type EventBody = {
  title: string;
  note: string;
  startsAt: string;
  endsAt: string;
  allDay: boolean;
  timeZone: string;
  repeat: { every: string; weekdays?: number[]; until?: string };
  remindMinutes: number[];
};

/** 이 브라우저의 시간대: 날짜 칸을 이 시간대로 읽는다 */
function browserZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

/** 처음 칸 값: 고칠 일정은 반복의 첫 차례에서, 새 일정은 고른 날 오전 9시 한 시간 */
function initialOf(event: CalendarEvent | null, day: Date, defaultRemind: readonly number[]) {
  const start = event ? new Date(event.seriesStartsAt) : new Date(day.getTime() + 9 * 3_600_000);
  const length = event
    ? new Date(event.endsAt).getTime() - new Date(event.startsAt).getTime()
    : 3_600_000;
  const end = new Date(start.getTime() + length);
  const repeat = repeatOf(event?.repeat);
  return {
    title: event?.title ?? '',
    note: event?.note ?? '',
    allDay: event?.allDay ?? false,
    day: dayKey(start),
    // 하루 종일은 끝(다음 날 0시)의 앞날이 마지막 날이다
    lastDay: dayKey(event?.allDay ? addDays(end, -1) : start),
    startTime: timeKey(start),
    endTime: timeKey(end),
    every: repeat.every,
    weekdays: repeat.weekdays,
    until: repeat.until,
    remind: [...(event?.remindMinutes ?? defaultRemind)],
  };
}

// 일정 하나를 만들거나 고치는 폼 (캘린더 C2, 2026-12-11): 칸의 상태와 보낼 본문만 가진다. 저장은 패널이 돌린다.
// 시각 일정의 끝이 시작보다 이르면 다음 날로 본다. 반복 일정을 고치면 반복 전체가 바뀐다.
export function EventForm({
  event,
  day,
  defaultRemind,
  busy,
  problem,
  onSubmit,
  onEdit,
  onClose,
  onRemove,
}: {
  /** 고칠 일정. 없으면 새로 만든다 */
  event: CalendarEvent | null;
  /** 새 일정의 날 */
  day: Date;
  /** 설정의 미리 알림 기본값 */
  defaultRemind: readonly number[];
  busy: boolean;
  problem: string | null;
  onSubmit: (body: EventBody, requestId: string) => Promise<boolean>;
  onEdit: () => void;
  onClose: () => void;
  onRemove: (() => void) | null;
}) {
  const id = useId();
  const requestId = useRef(crypto.randomUUID());
  const [v, setV] = useState(() => initialOf(event, day, defaultRemind));
  const [local, setLocal] = useState<string | null>(null);
  const set = (patch: Partial<typeof v>) => {
    onEdit();
    setLocal(null);
    setV({ ...v, ...patch });
  };

  function body(): EventBody | string {
    if (!v.title.trim()) return '제목을 적어 주세요';
    let start: Date | null;
    let end: Date | null;
    if (v.allDay) {
      start = dayOf(v.day);
      const last = dayOf(v.lastDay);
      end = last ? addDays(last, 1) : null;
    } else {
      start = joinDayTime(v.day, v.startTime);
      end = joinDayTime(v.day, v.endTime);
      if (start && end && end.getTime() < start.getTime()) end = addDays(end, 1);
    }
    if (!start || !end) return '날짜 · 시각을 확인해 주세요';
    if (end.getTime() <= start.getTime() && v.allDay) return '마지막 날이 첫날보다 앞이에요';
    return {
      title: v.title.trim(),
      note: v.note,
      startsAt: start.toISOString(),
      endsAt: end.toISOString(),
      allDay: v.allDay,
      timeZone: browserZone(),
      repeat: {
        every: v.every,
        ...(v.every === 'weekly' && v.weekdays.length > 0 ? { weekdays: v.weekdays } : {}),
        ...(v.every !== 'none' && v.until ? { until: v.until } : {}),
      },
      remindMinutes: v.remind,
    };
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const made = body();
    if (typeof made === 'string') return setLocal(made);
    await onSubmit(made, requestId.current);
  }

  const toggleRemind = (m: number) =>
    set({
      remind: v.remind.includes(m)
        ? v.remind.filter((x) => x !== m)
        : [...v.remind, m].sort((a, b) => a - b),
    });
  const toggleDay = (d: number) =>
    set({
      weekdays: v.weekdays.includes(d)
        ? v.weekdays.filter((x) => x !== d)
        : [...v.weekdays, d].sort((a, b) => a - b),
    });

  return (
    <form
      className="panel event-form"
      onSubmit={submit}
      aria-label={event ? '일정 편집' : '일정 추가'}
    >
      <label className="field">
        <span>제목</span>
        <input
          className="input"
          value={v.title}
          maxLength={200}
          onChange={(e) => set({ title: e.target.value })}
        />
      </label>
      <label className="row event-allday">
        <input
          type="checkbox"
          checked={v.allDay}
          onChange={(e) => set({ allDay: e.target.checked })}
        />
        하루 종일
      </label>
      <div className="row event-when">
        <label className="field">
          <span>{v.allDay ? '첫날' : '날짜'}</span>
          <input
            className="input"
            type="date"
            value={v.day}
            onChange={(e) => set({ day: e.target.value })}
          />
        </label>
        {v.allDay ? (
          <label className="field">
            <span>마지막 날</span>
            <input
              className="input"
              type="date"
              value={v.lastDay}
              min={v.day}
              onChange={(e) => set({ lastDay: e.target.value })}
            />
          </label>
        ) : (
          <>
            <label className="field">
              <span>시작</span>
              <input
                className="input"
                type="time"
                value={v.startTime}
                onChange={(e) => set({ startTime: e.target.value })}
              />
            </label>
            <label className="field">
              <span>끝</span>
              <input
                className="input"
                type="time"
                value={v.endTime}
                onChange={(e) => set({ endTime: e.target.value })}
              />
            </label>
          </>
        )}
      </div>
      <div className="row event-when">
        <label className="field">
          <span>반복</span>
          <select
            className="input"
            value={v.every}
            onChange={(e) => set({ every: e.target.value })}
          >
            {Object.entries(REPEAT_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {v.every !== 'none' && (
          <label className="field">
            <span>마지막 날 (비우면 계속)</span>
            <input
              className="input"
              type="date"
              value={v.until}
              min={v.day}
              onChange={(e) => set({ until: e.target.value })}
            />
          </label>
        )}
      </div>
      {v.every === 'weekly' && (
        <fieldset className="chips" aria-label="요일">
          {WEEKDAYS.map((w, i) => (
            <button
              key={w}
              type="button"
              className="chip"
              aria-pressed={v.weekdays.includes(i + 1)}
              onClick={() => toggleDay(i + 1)}
            >
              {w}
            </button>
          ))}
        </fieldset>
      )}
      <fieldset className="field">
        <legend>미리 알림 ({REMIND_MAX}개까지)</legend>
        <div className="chips">
          {REMIND_CHOICES.map((m) => {
            const on = v.remind.includes(m);
            return (
              <button
                key={m}
                type="button"
                className="chip"
                aria-pressed={on}
                disabled={!on && v.remind.length >= REMIND_MAX}
                onClick={() => toggleRemind(m)}
              >
                {remindText(m)}
              </button>
            );
          })}
        </div>
      </fieldset>
      <label className="field">
        <span>메모</span>
        <textarea
          id={`${id}-note`}
          className="input"
          rows={2}
          maxLength={2000}
          value={v.note}
          onChange={(e) => set({ note: e.target.value })}
        />
      </label>
      {event && repeatOf(event.repeat).every !== 'none' && (
        <small className="note">반복 일정은 모든 차례가 함께 바뀌어요</small>
      )}
      {(local ?? problem) && <p className="error">{local ?? problem}</p>}
      <div className="row">
        <SaveButton busy={busy} saved={false} label={event ? '저장' : '추가'} />
        <button type="button" className="ghost" onClick={onClose}>
          닫기
        </button>
        {onRemove && (
          <button type="button" className="ghost danger" onClick={onRemove} disabled={busy}>
            삭제
          </button>
        )}
      </div>
    </form>
  );
}
