import type { HubCopy } from '../../_hub/types';
import { api } from '../../_lib/client-api';
import type { Action } from '../../_lib/use-action';

// 사본 지우기 · 다시 만들기 (O2, docs/허브.md 5n): 세션의 사본 칸과 컴퓨터 화면이 함께 쓴다

/** 지우기. 커밋하지 않은 파일이 있으면 서버가 거절하고, 저장소가 무시하는 파일이 남았으면 한 번 더 묻는다 */
export async function removeCopy(
  copy: Pick<HubCopy, 'id' | 'branch'>,
  action: Action,
  reload: () => unknown,
): Promise<void> {
  if (!window.confirm(`사본 폴더를 지울까요? 커밋은 브랜치 ${copy.branch}에 남아요`)) return;
  const send = (confirm: boolean) =>
    action.run(
      `${copy.id}:remove`,
      () => api<HubCopy>('POST', `/api/workspaces/${copy.id}/remove`, { confirm }),
      {
        done: (left) => (left.state === 'removed' ? '사본을 지웠어요' : '사본을 지우는 중이에요'),
        reload,
      },
    );
  const reply = await send(false);
  if (!reply || reply.ok || reply.error.reason !== 'workspace_leftover') return;
  if (window.confirm(`${reply.error.message}. 그래도 지울까요?`)) await send(true);
  else action.clear();
}

export function retryCopy(copy: Pick<HubCopy, 'id'>, action: Action, reload: () => unknown) {
  return action.run(
    `${copy.id}:retry`,
    () => api<HubCopy>('POST', `/api/workspaces/${copy.id}/retry`),
    { done: '사본을 다시 만들어요', reload },
  );
}
