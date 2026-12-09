'use client';

import Link from 'next/link';
import { when } from '../../../_task/labels';
import { useProjectAutomations } from '../../../_task/live';

// 프로젝트 화면 아래의 자동화 줄 (2026-12-09): 이름 · 다음 · 지난 때와 켜짐/꺼짐. 누르면 스케줄 화면에서 고친다.
// 새 자동화는 대화로 말하면 Moda가 건다 (propose_setting schedule)
export function ProjectAutomationLines({ projectId }: { projectId: string }) {
  const automations = useProjectAutomations(projectId);
  const list = automations.data?.automations ?? null;
  return (
    <section className="stack" aria-labelledby="automation-title">
      <header className="work-section-head">
        <h2 id="automation-title">자동화</h2>
        <small>대화로 말하면 Moda가 걸어요</small>
      </header>
      {automations.error && <p className="error">{automations.error}</p>}
      {list === null ? (
        !automations.error && <p className="label-mono loading">불러오는 중…</p>
      ) : list.length === 0 ? (
        <p className="rows-empty">자동화 없음</p>
      ) : (
        <ul className="automation-lines">
          {list.map((a) => (
            <li key={a.key}>
              <Link href={a.href}>
                <span className="clamp-1">{a.title}</span>
                <small>
                  {[
                    a.nextRunAt ? `다음 ${when(a.nextRunAt)}` : null,
                    a.lastRunAt ? `지난 ${when(a.lastRunAt)}` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
                <span className={a.enabled ? 'auto-state on' : 'auto-state'}>
                  {a.enabled ? '켜짐' : '꺼짐'}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
