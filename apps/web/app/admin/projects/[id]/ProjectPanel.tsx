'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { api } from '../../../_lib/client-api';
import { useAction } from '../../../_lib/use-action';
import { PROJECT_DEPLOY_LABELS, when } from '../../../_task/labels';
import { useProject } from '../../../_task/live';
import type { Project } from '../../../_task/types';
import { STORE_HREF } from '../../menu';
import { type ProjectChanges, ProjectForm } from './ProjectForm';

const CONFLICT = '이미 바뀐 프로젝트예요. 최신 내용을 다시 읽었어요';

// 프로젝트 하나 (docs/운영.md 13.2): 머리(이름 · 주소 · 종류 · 배포)와 고치기 폼(설명 · 스택 · 명령 · 지도).
// 저장소 프로젝트는 여기서 보관한다. 앱 프로젝트는 앱 관리로 가는 링크를 두고, 앱을 지울 때 함께 보관된다
export function ProjectPanel({ id }: { id: string }) {
  const router = useRouter();
  const project = useProject(id);
  const save = useAction();
  const remove = useAction();
  const p = project.data;

  function edit(current: Project, changes: ProjectChanges) {
    void save.run(
      'save',
      () => api('PATCH', `/api/projects/${id}`, { ...changes, version: current.version }),
      { done: '프로젝트 저장', reload: project.reload, conflict: CONFLICT },
    );
  }

  async function archive(current: Project) {
    if (
      !window.confirm(
        `${current.name} 프로젝트를 보관할까요? 목록에서 빠지고 새 대화에 고를 수 없어요. 이미 연 대화는 그대로예요`,
      )
    )
      return;
    const reply = await remove.run(
      'archive',
      () => api('DELETE', `/api/projects/${id}`, { version: current.version }),
      { done: '프로젝트 보관', reload: project.reload, conflict: CONFLICT },
    );
    if (reply?.ok) router.push(STORE_HREF);
  }

  if (!p)
    return project.error ? (
      <p className="error">{project.error}</p>
    ) : (
      <p className="label-mono loading">불러오는 중…</p>
    );

  return (
    <>
      <header className="page-head">
        <div>
          <h1>{p.name}</h1>
          <p>
            {[
              p.slug,
              p.kind === 'app' ? '앱 프로젝트' : '저장소 프로젝트',
              PROJECT_DEPLOY_LABELS[p.deploy],
              p.archivedAt ? `보관 ${when(p.archivedAt)}` : `고침 ${when(p.updatedAt)}`,
            ].join(' · ')}
          </p>
        </div>
        <div className="row">
          {p.appId && (
            <Link className="ghost" href={`${STORE_HREF}/${p.appId}`}>
              앱 관리
            </Link>
          )}
          {p.kind === 'repo' && !p.archivedAt && (
            <button
              type="button"
              className="ghost danger"
              disabled={remove.busy !== null}
              onClick={() => void archive(p)}
            >
              보관
            </button>
          )}
        </div>
      </header>
      {(project.error ?? remove.problem) && (
        <p className="error">{project.error ?? remove.problem}</p>
      )}
      {p.archivedAt ? (
        <p className="note">보관한 프로젝트예요. 고칠 수 없어요</p>
      ) : (
        <ProjectForm
          key={p.version}
          project={p}
          busy={save.busy !== null}
          saved={save.done !== null}
          problem={save.problem}
          onSubmit={(changes) => edit(p, changes)}
        />
      )}
    </>
  );
}
