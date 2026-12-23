'use client';

import { api } from '../_lib/client-api';
import type { Action } from '../_lib/use-action';
import type { CodePull } from '../_task/types';

const STOPPED: Readonly<Record<string, string>> = {
  not_code: '취소됐거나 시간을 넘긴 검사라 멈췄어요. GitHub에서 다시 돌려 주세요',
  base_failing: '기준 브랜치에서도 떨어지는 검사라 멈췄어요',
  same_failure: '고친 뒤에도 똑같이 떨어져 멈췄어요',
  limit: '세 번 고쳤지만 통과하지 못해 멈췄어요',
  closed: 'GitHub에서 닫혔거나 머지된 PR이에요',
  gone: 'PR을 연 세션이 이 폴더에서 일하지 않아 멈췄어요',
  turn_failed: '고치던 일이 끝나지 못해 멈췄어요',
  nothing_new: 'Moda가 커밋한 것이 없어 멈췄어요. 대화의 답을 확인해 주세요',
  old_app: '이 컴퓨터의 Moida 앱을 새 버전으로 올려 주세요',
  push_login: '이 컴퓨터의 git이 GitHub에 로그인하지 못했어요',
  push_behind: 'PR 브랜치에 이 컴퓨터에 없는 커밋이 있어요',
  other_branch: '폴더가 PR의 브랜치에 있지 않아 올리지 못했어요',
  moved: '폴더의 커밋이 PR과 이어지지 않아 올리지 못했어요',
};
const CI: Readonly<Record<string, string>> = {
  success: 'CI 통과',
  pending: 'CI 도는 중',
  failure: 'CI 실패',
};

/** CI가 실패하면 이 세션의 Moda가 이어서 고치기 (O6a 2026-12-23, docs/허브.md 5w). 켜 둔 PR에만 앱이 커밋을 올린다 */
export function CodeFollow({
  pull,
  chatId,
  act,
  reload,
}: {
  pull: CodePull;
  chatId: string;
  act: Action;
  reload: () => unknown;
}) {
  const { on, stop } = pull.follow;
  const said = stateOf(pull);
  const set = (follow: boolean) =>
    void act.run(
      'follow',
      () => api('PATCH', `/api/p/code-github/pulls/${pull.id}`, { follow, chatId }),
      { reload },
    );
  return (
    <>
      <label>
        <input
          type="checkbox"
          checked={on}
          disabled={act.busy !== null}
          onChange={(e) => set(e.target.checked)}
        />
        CI가 실패하면 Moda가 이어서 고치기
      </label>
      {said && (
        <p className="note" role="status">
          {said}
        </p>
      )}
      {on && stop && stop !== 'closed' && (
        <button
          type="button"
          className="ghost small"
          disabled={act.busy !== null}
          onClick={() => set(true)}
        >
          다시 맡기기
        </button>
      )}
    </>
  );
}

function stateOf({ ci, follow }: CodePull): string | null {
  const { on, stop, status, attempt, failed } = follow;
  if (on && stop) return STOPPED[stop] ?? '고친 커밋을 올리지 못해 멈췄어요';
  if (on && status === 'asked') return 'CI가 실패했어요. 하던 일이 끝나면 고쳐요';
  if (on && status === 'fixing') return `${attempt}번째 고치는 중 · ${failed.join(' · ')}`;
  if (on && status === 'pushing') return '고친 커밋을 올리는 중이에요';
  if (on && status === 'held')
    return '테스트나 CI 설정이 바뀌었어요. 변경을 보고 올리면 이어서 해요';
  return CI[ci ?? ''] ?? null;
}
