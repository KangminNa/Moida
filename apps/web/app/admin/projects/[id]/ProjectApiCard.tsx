'use client';

import Link from 'next/link';
import { share } from '../../../_task/labels';
import { useServiceKeys } from '../../../_task/live';
import { PROJECTS_HREF } from '../../menu';

// 프로젝트 화면의 바깥 연결 카드 (2026-12-09): 살아 있는 키 수 · 이번 달 쓴 돈과 예산 막대 · 웹훅 · 이벤트 스트림.
// 누르면 API 탭 (docs/바깥연결.md)
export function ProjectApiCard({ projectId }: { projectId: string }) {
  const keys = useServiceKeys(projectId);
  const live = (keys.data?.items ?? []).filter((k) => !k.revokedAt);
  const spent = live.reduce((sum, k) => sum + k.spentMicros, 0);
  const budget = live.reduce((sum, k) => sum + k.budgetMicros, 0);
  const percent = budget > 0 ? Math.min(100, Math.round((spent / budget) * 100)) : 0;
  return (
    <Link className="room-card api" href={`${PROJECTS_HREF}/${projectId}?tab=service`}>
      <header>
        <small>API</small>
        <span className="pill">키 {live.length}</span>
      </header>
      <b>바깥 서비스 연결</b>
      <div className="room-preview api-budget">
        <small>
          이번 달 ${(spent / 1e6).toFixed(2)} / ${(budget / 1e6).toFixed(2)}
          {budget > 0 && ` · ${share(spent, budget)}`}
        </small>
        <span className="budget-bar" aria-hidden="true">
          <span style={{ width: `${percent}%` }} />
        </span>
      </div>
      <small className="room-foot">웹훅 · 이벤트 스트림</small>
    </Link>
  );
}
