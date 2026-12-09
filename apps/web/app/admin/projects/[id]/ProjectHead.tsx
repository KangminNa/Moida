'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { api } from '../../../_lib/client-api';
import { useLiveValue } from '../../../_lib/use-live';
import { useProjectChats } from '../../../_task/live';
import type { CodeRepoList, Project } from '../../../_task/types';
import { Icon } from '../../../_ui/Icon';
import { CHATS_HREF, HOME_HREF } from '../../menu';
import '../../chats/console-home.css';

// 프로젝트 화면의 머리 (2026-12-09): 뒤로 · 이름 · 어디서 열렸는지(가장 처음 대화) · 저장소 주소, 오른쪽에 동작 단추
export function ProjectHead({ project, actions }: { project: Project; actions: ReactNode }) {
  const chats = useProjectChats(project.id);
  const repos = useLiveValue('code-github-repos', async () => {
    const reply = project.repoId
      ? await api<CodeRepoList>('GET', '/api/p/code-github/repos')
      : null;
    // 플러그인이 꺼져 있으면 오류: 주소 없이 보인다
    return {
      ok: true as const,
      data: reply?.ok ? reply.data : { repos: [] as CodeRepoList['repos'] },
    };
  }, ['plugin.code_github.*']);
  const first = chats.data?.chats.at(-1) ?? null;
  const repo = repos.data?.repos.find((r) => r.id === project.repoId) ?? null;
  return (
    <header className="chat-head project-head">
      <Link className="chat-back" href={HOME_HREF} aria-label="뒤로">
        <Icon name="back" />
      </Link>
      <div className="chat-head-main">
        <h1 className="clamp-1">{project.name}</h1>
        <small>
          {first && (
            <>
              대화 <Link href={`${CHATS_HREF}/${first.id}`}>“{first.title}”</Link>에서 열림
            </>
          )}
          {first && repo && ' · '}
          {repo && (
            <a href={repo.url} target="_blank" rel="noopener noreferrer">
              {repo.url.replace(/^https:\/\//, '')}
            </a>
          )}
          {!first && !repo && (project.archivedAt ? '보관한 프로젝트' : '프로젝트')}
        </small>
      </div>
      <div className="row">{actions}</div>
    </header>
  );
}
