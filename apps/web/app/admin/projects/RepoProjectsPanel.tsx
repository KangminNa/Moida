'use client';

import Link from 'next/link';
import { useState } from 'react';
import { PROJECT_DEPLOY_LABELS } from '../../_task/labels';
import { useProjects } from '../../_task/live';
import { PROJECTS_HREF, ROOMS_HREF } from '../menu';
import { NewProjectPanel } from './NewProjectPanel';

// 프로젝트 (docs/운영.md 13.2): 소프트웨어(저장소의 코드)를 프로젝트로 둔다. 콘솔의 첫 화면(/admin, K1)이다.
// 줄을 누르면 프로젝트 화면(지도 · 스택 · 명령 · 배포). 저장소 프로젝트는 GitHub 저장소를 골라 만든다 (`NewProjectPanel`, K3a).
// 앱 프로젝트(2026-12-05 S9에 앱과 함께 없앰)의 남은 줄도 함께 보인다
export function RepoProjectsPanel() {
  const projects = useProjects();
  const [making, setMaking] = useState(false);
  const list = projects.data?.items ?? null;

  return (
    <>
      <header className="page-head">
        <div>
          <h1>프로젝트</h1>
          <p>{list ? `프로젝트 ${list.length}개` : '저장소 · 일반'}</p>
        </div>
        {!making && (
          <button type="button" className="cta small" onClick={() => setMaking(true)}>
            프로젝트 만들기
          </button>
        )}
      </header>
      {making && <NewProjectPanel onClose={() => setMaking(false)} onMade={projects.reload} />}
      {projects.error && <p className="error">{projects.error}</p>}
      {list === null ? (
        !projects.error && <p className="label-mono loading">불러오는 중…</p>
      ) : list.length === 0 ? (
        <p className="rows-empty">프로젝트 없음</p>
      ) : (
        <ul className="list" aria-label="프로젝트">
          {list.map((p) => (
            <li key={p.id} className="list-cell app-row">
              <div className="item-main">
                <b>
                  {p.name} {p.kind === 'app' && <span className="pill">앱 (없앰)</span>}
                  {p.kind === 'plain' && <span className="pill">일반</span>}{' '}
                  {p.kind === 'repo' && p.map === '' && <span className="pill">지도 없음</span>}
                </b>
                <small>
                  {[
                    p.slug,
                    p.description,
                    p.kind === 'repo' ? PROJECT_DEPLOY_LABELS[p.deploy] : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
              </div>
              <div className="row">
                <Link className="ghost" href={`${PROJECTS_HREF}/${p.id}`}>
                  열기
                </Link>
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="note">
        프로젝트 없는 작업까지 모두 보려면 <Link href={ROOMS_HREF}>작업 목록</Link>
      </p>
    </>
  );
}
