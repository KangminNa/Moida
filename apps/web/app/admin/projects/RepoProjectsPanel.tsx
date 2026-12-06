'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import { useLiveValue } from '../../_lib/use-live';
import { PROJECT_DEPLOY_LABELS } from '../../_task/labels';
import { useProjects } from '../../_task/live';
import type { CodeRepoList, Project } from '../../_task/types';
import { PROJECTS_HREF, ROOMS_HREF } from '../menu';
import { type CreateProjectBody, RepoProjectForm } from './RepoProjectForm';

// 프로젝트 (docs/운영.md 13.2): 소프트웨어(저장소의 코드)를 프로젝트로 둔다. 콘솔의 첫 화면(/admin, K1)이다.
// 줄을 누르면 프로젝트 화면(지도 · 스택 · 명령 · 배포). 만들 때 코드 플러그인에 등록한 저장소를 고를 수 있다.
// 앱 프로젝트(2026-12-05 S9에 앱과 함께 없앰)의 남은 줄도 함께 보인다
export function RepoProjectsPanel() {
  const router = useRouter();
  const projects = useProjects();
  const save = useAction();
  const [making, setMaking] = useState(false);
  // 코드 플러그인이 꺼져 있으면 패키지 경로가 없다 (404): 저장소 고르기 없이 만든다
  const repos = useLiveValue(
    'code-repos',
    () => api<CodeRepoList>('GET', '/api/p/code-github/repos'),
    ['plugin.code_github.*', 'platform.plugin.changed'],
  );
  const list = projects.data?.items ?? null;
  const choices = (repos.data?.repos ?? []).filter((r) => r.archivedAt === null);

  async function create(body: CreateProjectBody): Promise<boolean> {
    const made = await save.run('create', () => api<Project>('POST', '/api/projects', body), {
      done: '프로젝트 만듦',
      reload: projects.reload,
    });
    if (!made?.ok) return false;
    setMaking(false);
    router.push(`${PROJECTS_HREF}/${made.data.id}`);
    return true;
  }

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
      {making && (
        <RepoProjectForm
          repos={choices}
          busy={save.busy !== null}
          problem={save.problem}
          onSubmit={create}
          onClose={() => {
            save.clear();
            setMaking(false);
          }}
        />
      )}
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
