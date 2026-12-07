'use client';

import { ago } from '../../../_lib/time-ago';
import { useServiceRuns } from '../../../_task/live';
import type { ServiceRun } from '../../../_task/types';
import { usd } from '../../ai/cost';

/** 요청 상태의 이름 (서버 service_runs.status) */
const STATUS: Record<ServiceRun['status'], string> = {
  queued: '기다림',
  running: '도는 중',
  done: '끝남',
  failed: '실패',
  cancelled: '거둠',
  expired: '하루 지나 버림',
};

/** 화면에 보이는 최근 요청 수 (서버는 50개를 준다) */
const SHOWN = 8;

const runLine = (r: ServiceRun) =>
  [
    STATUS[r.status],
    r.status === 'queued' && r.position !== null ? `${r.position}번째` : null,
    r.costMicros ? usd(r.costMicros / 1_000_000) : null,
    ago(r.finishedAt ?? r.startedAt ?? r.createdAt),
  ]
    .filter(Boolean)
    .join(' · ');

// 키 하나의 최근 요청 (docs/바깥연결.md): 상태 · 비용 · 지난 시간, 실패면 까닭. 지시 · 결과 글은 싣지 않는다 (보낸 쪽이 웹훅 · GET으로 받는다)
export function ServiceRunsPanel({ keyId }: { keyId: string }) {
  const runs = useServiceRuns(keyId);
  const items = runs.data?.items ?? null;
  return (
    <section className="stack" aria-label="최근 요청">
      <b>최근 요청</b>
      {runs.error && <p className="error">{runs.error}</p>}
      {items === null ? (
        !runs.error && <p className="label-mono loading">불러오는 중…</p>
      ) : items.length === 0 ? (
        <p className="rows-empty">아직 받은 요청 없음</p>
      ) : (
        <ul className="list">
          {items.slice(0, SHOWN).map((r) => (
            <li key={r.id} className="list-cell">
              <div className="item-main">
                <b>
                  {r.status === 'running' && <span className="dot run" aria-hidden="true" />}{' '}
                  {r.label ?? r.requestId}
                </b>
                <small>{runLine(r)}</small>
                {r.error && <small className="error">{r.error}</small>}
              </div>
            </li>
          ))}
        </ul>
      )}
      {items !== null && items.length > SHOWN && (
        <small className="note">
          최근 {SHOWN}개만 보여요 (전체 {items.length}개)
        </small>
      )}
    </section>
  );
}
