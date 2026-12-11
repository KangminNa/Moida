'use client';

import { useRouter } from 'next/navigation';
import { useRef } from 'react';
import { api } from '../../../_lib/client-api';
import { useAction } from '../../../_lib/use-action';
import { PROJECT_DEPLOY_LABELS, when } from '../../../_task/labels';
import { useProject } from '../../../_task/live';
import type { Project } from '../../../_task/types';
import { PROJECTS_HREF } from '../../menu';
import { HooksPanel } from './HooksPanel';
import { ProjectAutomationsPanel } from './ProjectAutomationsPanel';
import { ProjectBoardPanel } from './ProjectBoardPanel';
import { ProjectChatPanel } from './ProjectChatPanel';
import { ProjectEnv } from './ProjectEnv';
import { type ProjectChanges, ProjectForm } from './ProjectForm';
import { ProjectHead } from './ProjectHead';
import { ProjectModaAside } from './ProjectModaAside';
import { ProjectServicePanel } from './ProjectServicePanel';
import { ProjectTabs } from './ProjectTabs';
import { ProjectToolsPanel } from './ProjectToolsPanel';
import { ProjectWorkPanel } from './ProjectWorkPanel';
import { WorkItemsPanel } from './WorkItemsPanel';

const CONFLICT = '이미 바뀐 프로젝트예요. 최신 내용을 다시 읽었어요';

/** 프로젝트 화면의 탭 (2026-12-09, docs/작업장.md 19장): 작업 · 자동화 · API(바깥 연결) · 설정 */
export type ProjectTab = 'work' | 'automations' | 'service' | 'setup';

/** 종류의 이름 */
const KIND_NAMES: Record<string, string> = {
  repo: '저장소 프로젝트',
  plain: '일반 프로젝트',
  newsletter: '뉴스레터',
  app: '앱 프로젝트 (없앤 기능)',
};

// 프로젝트 하나 (docs/운영.md 13.2): 머리(이름 · 주소 · 종류 · 배포)와 고치기 폼(설명 · 스택 · 명령 · 지도).
// 저장소 프로젝트는 여기서 보관하고, 저장소가 이어져 있으면 지도 만들기를 맡긴다 (P2: 설계 에이전트의 코드 작업 → AGENTS.md PR). 앱 프로젝트는 앱 관리로 가는 링크를 두고, 앱을 지울 때 함께 보관된다
export function ProjectPanel({
  id,
  tab,
  roomId,
}: {
  id: string;
  tab: ProjectTab;
  /** 작업공간에서 고른 작업 (?room=) */
  roomId: string | null;
}) {
  const router = useRouter();
  const project = useProject(id);
  const save = useAction();
  const remove = useAction();
  const mapping = useAction();
  // 응답을 못 받아 다시 눌러도 일은 하나만 열리게: 성공한 뒤에만 새 요청 id
  const mapRequest = useRef<string | null>(null);
  const p = project.data;

  function edit(current: Project, changes: ProjectChanges) {
    void save.run(
      'save',
      () => api('PATCH', `/api/projects/${id}`, { ...changes, version: current.version }),
      { done: '프로젝트 저장', reload: project.reload, conflict: CONFLICT },
    );
  }

  async function buildMap() {
    mapRequest.current ??= crypto.randomUUID();
    const requestId = mapRequest.current;
    const reply = await mapping.run(
      'map',
      () => api('POST', `/api/projects/${id}/map`, { requestId }),
      { done: '설계 에이전트에게 지도 만들기를 맡겼어요', reload: project.reload },
    );
    if (reply?.ok) mapRequest.current = null;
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
    if (reply?.ok) router.push(PROJECTS_HREF);
  }

  if (!p)
    return project.error ? (
      <p className="error">{project.error}</p>
    ) : (
      <p className="label-mono loading">불러오는 중…</p>
    );

  return (
    <>
      <ProjectHead
        project={p}
        actions={
          <>
            {p.kind === 'repo' && p.repoId && !p.archivedAt && (
              <button
                type="button"
                className="ghost"
                disabled={mapping.busy !== null}
                onClick={() => void buildMap()}
              >
                지도 만들기
              </button>
            )}
            {(p.kind === 'repo' || p.kind === 'plain') && !p.archivedAt && (
              <button
                type="button"
                className="ghost danger"
                disabled={remove.busy !== null}
                onClick={() => void archive(p)}
              >
                보관
              </button>
            )}
          </>
        }
      />
      {(project.error ?? remove.problem ?? mapping.problem) && (
        <p className="error">{project.error ?? remove.problem ?? mapping.problem}</p>
      )}
      <ProjectTabs project={p} tab={tab} />
      {tab === 'work' &&
        (roomId ? (
          <ProjectBoardPanel
            projectId={p.id}
            hasRepo={p.repoId !== null}
            open={!p.archivedAt}
            roomId={roomId}
            moda={<ProjectChatPanel projectId={p.id} open={!p.archivedAt} />}
          />
        ) : (
          <div className="project-work">
            <ProjectWorkPanel
              projectId={p.id}
              projectName={p.name}
              hasRepo={p.repoId !== null}
              open={!p.archivedAt}
            />
            <ProjectModaAside projectId={p.id} open={!p.archivedAt} />
          </div>
        ))}
      {tab === 'automations' && <ProjectAutomationsPanel projectId={p.id} />}
      {tab === 'service' && <ProjectServicePanel projectId={p.id} open={!p.archivedAt} />}
      {tab === 'setup' && (
        <>
          <p className="muted project-meta">
            {[
              KIND_NAMES[p.kind] ?? p.kind,
              p.kind === 'repo' ? PROJECT_DEPLOY_LABELS[p.deploy] : null,
              p.archivedAt ? `보관 ${when(p.archivedAt)}` : `고침 ${when(p.updatedAt)}`,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          {p.kind === 'repo' && !p.archivedAt && <WorkItemsPanel projectId={p.id} />}
          {p.kind === 'repo' && <ProjectEnv project={p} />}
          {!p.archivedAt && <HooksPanel projectId={p.id} />}
          {!p.archivedAt && <ProjectToolsPanel projectId={p.id} />}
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
      )}
    </>
  );
}
