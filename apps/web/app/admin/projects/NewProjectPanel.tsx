'use client';

import { useRouter } from 'next/navigation';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import { useLiveValue } from '../../_lib/use-live';
import type { CodeRepo, Project, RemoteRepoList } from '../../_task/types';
import { PROJECTS_HREF } from '../menu';
import { type NewProject, RepoProjectForm } from './RepoProjectForm';

// 새 프로젝트 (K3a, docs/운영.md 13.2): 만들기를 누를 때만 GitHub 저장소 목록을 읽는다 (변경 신호를 따라 GitHub를 다시 부르지 않는다).
// 고른 저장소가 아직 코드 플러그인에 없으면 먼저 등록하고(기본 브랜치를 base로) 그 id로 프로젝트를 만든다.
// task는 code-github를 모르므로 두 API를 화면이 차례로 부른다
export function NewProjectPanel({
  onClose,
  onMade,
  onDone,
}: {
  onClose: () => void;
  /** 만든 뒤 목록 다시 읽기 */
  onMade: () => Promise<void>;
  /** 만든 프로젝트로 할 일 (작업 화면은 거기서 새 작업을 연다). 없으면 그 프로젝트 화면으로 */
  onDone?: (project: Project) => void;
}) {
  const router = useRouter();
  const save = useAction();
  const remote = useLiveValue(
    'code-remote-repos',
    () => api<RemoteRepoList>('GET', '/api/p/code-github/remote-repos'),
    null,
  );

  async function create(project: NewProject): Promise<boolean> {
    const { repo, ...fields } = project;
    const made = await save.run<Project>(
      'create',
      async () => {
        let repoId = repo?.repoId ?? null;
        if (repo && repoId === null) {
          const added = await api<CodeRepo>('POST', '/api/p/code-github/repos', {
            name: repo.fullName.split('/').pop() ?? repo.fullName,
            url: repo.url,
            base: repo.defaultBranch,
          });
          if (!added.ok) return added;
          repoId = added.data.id;
        }
        return api<Project>('POST', '/api/projects', { ...fields, repoId });
      },
      { done: '프로젝트 만듦', reload: onMade },
    );
    if (!made?.ok) {
      // 등록까지 됐다면 다시 누를 때 repoId를 쓰게 목록을 다시 읽는다
      await remote.reload();
      return false;
    }
    if (onDone) onDone(made.data);
    else router.push(`${PROJECTS_HREF}/${made.data.id}`);
    return true;
  }

  return (
    <RepoProjectForm
      repos={remote.data?.repos ?? null}
      reposProblem={remote.error}
      busy={save.busy !== null}
      problem={save.problem}
      onSubmit={create}
      onClose={() => {
        save.clear();
        onClose();
      }}
    />
  );
}
