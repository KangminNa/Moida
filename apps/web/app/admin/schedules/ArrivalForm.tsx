'use client';

import { type FormEvent, useId, useState } from 'react';
import type { Schedule } from '../../_task/types';
import type { ScheduleBody } from './ScheduleForm';

/** 하루에 깨우는 수의 끝 (서버의 Schedule.DAILY_MAX_LIMIT) */
const DAILY_MAX_LIMIT = 288;

// 새것이 오면 도는 스케줄을 고치는 폼 (docs/허브.md 8p장): 켬 · 이름 · 지시 · 하루 한도만.
// 어디를 몇 분마다 확인할지는 그 대화에서 Moda에게 말해 바꾼다 (앱이 쥔 값이다)
export function ArrivalForm({
  schedule: s,
  busy,
  problem,
  onSubmit,
  onEdit,
  onClose,
}: {
  schedule: Schedule;
  busy: boolean;
  problem: string | null;
  onSubmit: (body: ScheduleBody) => void;
  /** 칸을 고쳤다: 앞의 오류 문구를 지운다 */
  onEdit: () => void;
  onClose: () => void;
}) {
  const id = useId();
  const [title, setTitle] = useState(s.title);
  const [enabled, setEnabled] = useState(s.enabled);
  const [instruction, setInstruction] = useState(s.instruction);
  const [dailyMax, setDailyMax] = useState(s.dailyMax);

  function submit(event: FormEvent) {
    event.preventDefault();
    onSubmit({
      title: title.trim(),
      agentId: s.agentId,
      enabled,
      mode: s.mode,
      everyMinutes: s.everyMinutes ?? undefined,
      timeZone: s.timeZone,
      instruction: instruction.trim(),
      destination: s.destination,
      deliver: s.deliver,
      rules: s.rules,
      trigger: s.trigger,
      afterId: null,
      dailyMax,
      targetHubId: s.targetHubId,
      graceMinutes: s.graceMinutes,
    });
  }

  return (
    <form
      className="panel stack"
      onSubmit={submit}
      onChange={onEdit}
      aria-label={`${s.title} 편집`}
    >
      <b>{s.title} 편집</b>
      <div className="field">
        <label htmlFor={`${id}-title`}>이름</label>
        <input
          id={`${id}-title`}
          className="input"
          value={title}
          required
          maxLength={120}
          onChange={(e) => setTitle(e.target.value)}
        />
      </div>
      <label className="check">
        <input type="checkbox" checked={enabled} onChange={() => setEnabled(!enabled)} />
        켜기
      </label>
      <div className="field">
        <label htmlFor={`${id}-text`}>새것이 오면 할 일</label>
        <textarea
          id={`${id}-text`}
          className="input"
          rows={3}
          value={instruction}
          required
          maxLength={4000}
          onChange={(e) => setInstruction(e.target.value)}
        />
        <small>읽고 정리하기만 해요. 고치거나 보내는 일은 답을 보고 대화에서 시켜 주세요</small>
      </div>
      <div className="field">
        <label htmlFor={`${id}-max`}>하루 한도</label>
        <input
          id={`${id}-max`}
          className="input"
          type="number"
          min={1}
          max={DAILY_MAX_LIMIT}
          value={dailyMax}
          required
          onChange={(e) => setDailyMax(Number(e.target.value))}
        />
        <small>한도를 넘은 새것은 다음 날 한 번에 모아 읽어요</small>
      </div>
      {problem && <p className="error">{problem}</p>}
      <div className="row">
        <button
          type="submit"
          className="cta small"
          disabled={busy || !title.trim() || !instruction.trim()}
        >
          저장
        </button>
        <button type="button" className="ghost" onClick={onClose}>
          닫기
        </button>
      </div>
    </form>
  );
}
