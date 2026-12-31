'use client';

import Link from 'next/link';
import { useState } from 'react';
import { flowLine } from '../../_hub/flow';
import type { SiteFlow } from '../../_hub/types';
import { DESTINATION_LABELS, when } from '../../_task/labels';
import { scheduleLabel } from '../../_task/schedule-label';
import type { Schedule } from '../../_task/types';
import { RunLines } from './RunLines';

/** 오늘(스케줄의 시간대 기준) 만든 작업 수 */
function todayRuns(s: Schedule): number {
  try {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: s.timeZone }).format(new Date());
    return s.runDay === today ? s.dayRuns : 0;
  } catch {
    return 0;
  }
}

/** 스케줄 한 줄: 이름 · 언제 · 오늘 돈 수 · 어디로. 새것이 오면 도는 것은 어느 컴퓨터가 어디를 확인하는지도 */
export function ScheduleRow({
  schedule: s,
  agent,
  place,
  flow,
  busy,
  onRun,
  onEdit,
  onRemove,
}: {
  schedule: Schedule;
  /** 담당의 이름 */
  agent: string;
  /** 일할 컴퓨터의 이름. 서버면 null */
  place: string | null;
  /** 새것을 확인하는 앱의 모습 (계기 arrive) */
  flow: SiteFlow | null;
  busy: boolean;
  onRun: () => void;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const [runs, setRuns] = useState(false);
  const arrive = s.trigger === 'arrive';
  return (
    <li className="list-cell schedule-row">
      <div className="item-main">
        <b>{s.title}</b>
        <small>
          {scheduleLabel(s)} · {arrive ? '' : `${place ?? agent} · `}오늘 {todayRuns(s)}/
          {s.dailyMax}
          {s.nextRunAt ? ` · 다음 ${when(s.nextRunAt)}` : ''}
          {' · '}
          {s.chatId ? (
            <Link href={`/admin/chats/${s.chatId}`}>대화</Link>
          ) : (
            (DESTINATION_LABELS[s.destination] ?? s.destination)
          )}
        </small>
        {flow && <small>{flowLine(flow)}</small>}
      </div>
      <div className="row">
        <button type="button" className="ghost" aria-expanded={runs} onClick={() => setRuns(!runs)}>
          지난 실행
        </button>
        {!arrive && (
          <button type="button" className="ghost" disabled={busy} onClick={onRun}>
            지금 실행
          </button>
        )}
        <button type="button" className="ghost" onClick={onEdit}>
          편집
        </button>
        <button type="button" className="ghost" disabled={busy} onClick={onRemove}>
          삭제
        </button>
      </div>
      {runs && <RunLines scheduleId={s.id} />}
    </li>
  );
}
