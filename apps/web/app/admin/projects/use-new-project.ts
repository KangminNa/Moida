import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import { useLiveValue } from '../../_lib/use-live';
import type { CodeRepo, Project, RemoteRepoList } from '../../_task/types';
import type { NewProject } from './RepoProjectForm';

/** 고를 GitHub 저장소 (서버의 GitHub 토큰으로 보이는 것). 변경 신호를 따라 GitHub를 다시 부르지 않는다 */
export function useRemoteRepos() {
  return useLiveValue(
    'code-remote-repos',
    () => api<RemoteRepoList>('GET', '/api/p/code-github/remote-repos'),
    null,
  );
}

// 새 프로젝트 만들기 (K3a, docs/운영.md 13.2): 고른 저장소가 아직 코드 플러그인에 없으면 먼저 등록하고(기본 브랜치를 base로)
// 그 id로 프로젝트를 만든다. task는 code-github를 모르므로 두 API를 화면이 차례로 부른다.
// 프로젝트 화면의 폼과 작업 화면의 프로젝트 추가 창이 함께 쓴다
export function useNewProject(onMade: () => Promise<void>) {
  const save = useAction();
  async function create({ repo, ...fields }: NewProject): Promise<Project | null> {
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
    return made?.ok ? made.data : null;
  }
  return { save, create };
}
