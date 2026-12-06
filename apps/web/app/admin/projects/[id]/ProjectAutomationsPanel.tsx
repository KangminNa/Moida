'use client';

import Link from 'next/link';
import { when } from '../../../_task/labels';
import { useProjectAutomations } from '../../../_task/live';

// 프로젝트의 자동화 (docs/작업장.md 17.5, C-D6): 이 프로젝트 · 그 작업에 건 스케줄과, 뉴스레터면 검색의 반복 작업(수집 · 회차 · 판정 · 제안).
// 줄을 누르면 그것을 고치는 화면. 새 자동화는 대화에서 Moda 에이전트에게 말한다 (propose_setting schedule)
export function ProjectAutomationsPanel({ projectId }: { projectId: string }) {
  const automations = useProjectAutomations(projectId);
  const list = automations.data?.automations ?? null;
  return (
    <section className="stack" aria-label="자동화">
      {automations.error && <p className="error">{automations.error}</p>}
      {list === null ? (
        !automations.error && <p className="label-mono loading">불러오는 중…</p>
      ) : list.length === 0 ? (
        <p className="rows-empty">
          자동화 없음 · 대화에서 되풀이할 일을 말하면 Moda 에이전트가 제안해요
        </p>
      ) : (
        <ul className="list">
          {list.map((a) => (
            <li key={a.key} className="list-cell">
              <div className="item-main">
                <b>
                  {a.title} {!a.enabled && <span className="pill">꺼짐</span>}
                </b>
                <small>
                  {[
                    a.source === 'module' ? a.when : null,
                    a.nextRunAt ? `다음 ${when(a.nextRunAt)}` : null,
                    a.lastRunAt ? `지난 ${when(a.lastRunAt)}` : '아직 안 돎',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
              </div>
              <Link className="ghost small" href={a.href}>
                열기
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
