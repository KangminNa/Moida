'use client';

import { type FormEvent, useState } from 'react';
import { REMIND_CHOICES, REMIND_MAX, remindText } from '../../_calendar/labels';
import type { CalendarSetting } from '../../_calendar/types';
import { SaveButton } from '../../_ui/SaveButton';

/** 저장할 때 보내는 본문 (PUT /api/calendar/settings). version은 패널이 붙인다 */
export type CalendarSettingBody = {
  todayAt: string | null;
  defaultRemind: number[];
  timeZone: string;
};

/** 아침 알림을 처음 켤 때의 시각 */
const MORNING = '08:00';

// 캘린더 알림 설정의 칸 (캘린더 C2, 2026-12-11): 아침 알림 시각(끄기) · 새 일정의 미리 알림 기본값 · 시간대
export function CalendarNoticeForm({
  setting,
  busy,
  saved,
  problem,
  onSubmit,
  onEdit,
}: {
  setting: CalendarSetting;
  busy: boolean;
  saved: boolean;
  problem: string | null;
  onSubmit: (body: CalendarSettingBody) => void;
  onEdit: () => void;
}) {
  const [morning, setMorning] = useState(setting.todayAt !== null);
  const [at, setAt] = useState(setting.todayAt ?? MORNING);
  const [remind, setRemind] = useState<number[]>([...setting.defaultRemind]);
  const [zone, setZone] = useState(setting.timeZone);
  const edit =
    <T,>(set: (v: T) => void) =>
    (v: T) => {
      onEdit();
      set(v);
    };

  function submit(e: FormEvent) {
    e.preventDefault();
    onSubmit({ todayAt: morning ? at : null, defaultRemind: remind, timeZone: zone.trim() });
  }

  const toggle = (m: number) =>
    edit(setRemind)(
      remind.includes(m) ? remind.filter((x) => x !== m) : [...remind, m].sort((a, b) => a - b),
    );

  return (
    <form className="panel" onSubmit={submit} aria-label="캘린더 알림">
      <h2>캘린더</h2>
      <p className="note">
        아침 알림은 그날 일정 · 자동화 · 끝까지 모드 · 승인 기다림을 한 번에 보내요. 알릴 것이 없는
        날은 보내지 않아요
      </p>
      <label className="row">
        <input
          type="checkbox"
          checked={morning}
          onChange={(e) => edit(setMorning)(e.target.checked)}
        />
        아침 알림
      </label>
      {morning && (
        <label className="field">
          <span>시각</span>
          <input
            className="input"
            type="time"
            value={at}
            onChange={(e) => edit(setAt)(e.target.value)}
          />
        </label>
      )}
      <fieldset className="field">
        <legend>새 일정의 미리 알림 ({REMIND_MAX}개까지)</legend>
        <div className="chips">
          {REMIND_CHOICES.map((m) => {
            const on = remind.includes(m);
            return (
              <button
                key={m}
                type="button"
                className="chip"
                aria-pressed={on}
                disabled={!on && remind.length >= REMIND_MAX}
                onClick={() => toggle(m)}
              >
                {remindText(m)}
              </button>
            );
          })}
        </div>
      </fieldset>
      <label className="field">
        <span>시간대 (아침 알림의 시각을 읽는 곳)</span>
        <input
          className="input"
          value={zone}
          maxLength={64}
          onChange={(e) => edit(setZone)(e.target.value)}
        />
      </label>
      {problem && <p className="error">{problem}</p>}
      <SaveButton busy={busy} saved={saved} />
    </form>
  );
}
