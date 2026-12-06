'use client';

import { useProjectOverview } from '../../../_task/live';
import { Tick } from '../../../_ui/Tick';

// 프로젝트 개요 (docs/작업장.md 17.5, C): 돌고 있음 · 지켜보는 중 · 사람 기다림 세 칸과 자동화 수.
// 콘솔 K1부터 작업공간 탭의 맨 위에 둔다 (작업은 작업공간의 레인). 일 · 승인 수는 task가 센다 (api/projects/:id/overview)
export function ProjectOverviewPanel({ projectId }: { projectId: string }) {
  const overview = useProjectOverview(projectId);
  const o = overview.data;
  return (
    <>
      {overview.error && <p className="error">{overview.error}</p>}
      {o === null ? (
        !overview.error && <p className="label-mono loading">불러오는 중…</p>
      ) : (
        <ul className="project-stats" aria-label="개요">
          <li className="panel">
            <small>돌고 있음</small>
            <b>
              <Tick value={o.running} />
            </b>
          </li>
          <li className="panel">
            <small>지켜보는 중</small>
            <b>
              <Tick value={o.watching} />
            </b>
          </li>
          <li className="panel">
            <small>사람 기다림</small>
            <b>
              <Tick value={o.waiting} />
            </b>
          </li>
          <li className="panel">
            <small>자동화</small>
            <b>
              {o.automations.enabled} / {o.automations.total}
            </b>
          </li>
        </ul>
      )}
    </>
  );
}
