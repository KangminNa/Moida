'use client';

import { useRouter } from 'next/navigation';
import { PROJECTS_HREF } from '../menu';
import { type NewProject, RepoProjectForm } from './RepoProjectForm';
import { useNewProject, useRemoteRepos } from './use-new-project';

// 새 프로젝트 (K3a, docs/운영.md 13.2): 만들기를 누를 때만 GitHub 저장소 목록을 읽는다. 만들면 그 프로젝트 화면으로
export function NewProjectPanel({
  onClose,
  onMade,
}: {
  onClose: () => void;
  /** 만든 뒤 목록 다시 읽기 */
  onMade: () => Promise<void>;
}) {
  const router = useRouter();
  const { save, create } = useNewProject(onMade);
  const remote = useRemoteRepos();

  async function submit(project: NewProject): Promise<boolean> {
    const made = await create(project);
    // 등록까지 됐다면 다시 누를 때 repoId를 쓰게 목록을 다시 읽는다
    if (made) router.push(`${PROJECTS_HREF}/${made.id}`);
    else await remote.reload();
    return made !== null;
  }

  return (
    <RepoProjectForm
      repos={remote.data?.repos ?? null}
      reposProblem={remote.error}
      busy={save.busy !== null}
      problem={save.problem}
      onSubmit={submit}
      onClose={() => {
        save.clear();
        onClose();
      }}
    />
  );
}
