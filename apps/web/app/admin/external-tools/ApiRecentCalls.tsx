'use client';

import { api } from '../../_lib/client-api';
import { ago } from '../../_lib/time-ago';
import { useLiveValue } from '../../_lib/use-live';
import type { ApiCallList, ApiConnector } from '../../_task/types';

/** 부르기의 상태 문구 */
export const CALL_STATE: Readonly<Record<string, string>> = {
  held: '승인 기다림',
  running: '부르는 중',
  polling: '기다리는 중',
  fetching: '파일 받는 중',
  done: '끝남',
  failed: '실패',
  refused: '승인 안 됨',
};

/** 커넥터의 최근 부르기 20개 (에이전트의 부르기 · 관리자의 시험) */
export function RecentCalls({ connector }: { connector: ApiConnector }) {
  const calls = useLiveValue(
    `api-calls-${connector.id}`,
    () => api<ApiCallList>('GET', `/api/api-connectors/${connector.id}/calls`),
    ['task.api_call.*', 'task.approval.*'],
  );
  if (calls.error) return <p className="error">{calls.error}</p>;
  const list = calls.data?.calls ?? null;
  if (list === null) return <p className="label-mono loading">불러오는 중…</p>;
  if (list.length === 0) return <p className="rows-empty">부른 적 없음</p>;
  return (
    <ul className="list" aria-label={`${connector.title} 최근 부르기`}>
      {list.map((r) => (
        <li key={r.id} className="list-cell">
          <small>
            {ago(r.createdAt)} · {r.operation} · {CALL_STATE[r.status] ?? r.status}
            {r.tried ? ' · 관리자 시험' : ''}
            {r.outputIds.length > 0 ? ` · 파일 ${r.outputIds.length}개 (결과물)` : ''}
          </small>
          {r.error && <p className="error">{r.error}</p>}
          {r.answer !== null && <code className="mono clamp">{oneLine(r.answer)}</code>}
        </li>
      ))}
    </ul>
  );
}

/** 답을 한 줄로 (200자) */
function oneLine(answer: unknown): string {
  const text = JSON.stringify(answer);
  return text.length > 200 ? `${text.slice(0, 200)}…` : text;
}
