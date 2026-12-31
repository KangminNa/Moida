'use client';

import Link from 'next/link';
import { RUN_OUTCOME_LABELS, when } from '../../_task/labels';
import { useScheduleRuns } from '../../_task/live';

/** 스케줄 하나의 지난 실행 (docs/허브.md 8r장): 차례마다 결과 한 줄. 건너뛴 까닭도 여기 남는다 */
export function RunLines({ scheduleId }: { scheduleId: string }) {
  const { data, error } = useScheduleRuns(scheduleId);
  if (error) return <p className="error">{error}</p>;
  if (!data) return <p className="label-mono loading">불러오는 중…</p>;
  if (data.runs.length === 0) return <p className="rows-empty">지난 실행 없음</p>;
  return (
    <ul className="schedule-runs" aria-label="지난 실행">
      {data.runs.map((r) => (
        <li key={r.id}>
          <time dateTime={r.slot}>{when(r.slot)}</time>
          {/* 해낸 차례는 무엇을 했는지 적은 줄이면 된다 */}
          {!(r.outcome === 'done' && r.note) && (
            <span data-outcome={r.outcome}>{RUN_OUTCOME_LABELS[r.outcome]}</span>
          )}
          <span>{r.note}</span>
          {r.chatId && <Link href={`/admin/chats/${r.chatId}`}>대화</Link>}
        </li>
      ))}
    </ul>
  );
}
