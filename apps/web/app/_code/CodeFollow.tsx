'use client';

import { api } from '../_lib/client-api';
import type { Action } from '../_lib/use-action';
import type { CodePull, CodeReviewItem } from '../_task/types';
import { needsReply } from './CodeReviews';
import { PULLS } from './use-pull';

const STOPPED: Readonly<Record<string, string>> = {
  not_code: '취소됐거나 시간을 넘긴 검사라 멈췄어요. GitHub에서 다시 돌려 주세요',
  base_failing: '기준 브랜치에서도 떨어지는 검사라 멈췄어요',
  same_failure: '고친 뒤에도 똑같이 떨어져 멈췄어요',
  limit: '세 번 고쳤지만 통과하지 못해 멈췄어요',
  review_limit: '리뷰 의견을 열 번 반영해 멈췄어요',
  unreadable: 'GitHub에서 의견을 읽지 못해 멈췄어요. 토큰의 Pull requests 권한을 확인해 주세요',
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
/** 고친 커밋을 사람이 보고 올려야 하는 까닭 */
const HELD: Readonly<Record<string, string>> = {
  needs_person: '테스트나 CI 설정이 바뀌었어요. 변경을 보고 올리면 이어서 해요',
  unpushed: '올리지 않은 다른 커밋이 함께 있어요. 변경을 보고 올리면 이어서 해요',
};
const CI: Readonly<Record<string, string>> = {
  success: 'CI 통과',
  pending: 'CI 도는 중',
  failure: 'CI 실패',
};

const REVIEW: Readonly<Record<string, string>> = {
  asked: '리뷰 의견이 달렸어요. 하던 일이 끝나면 고쳐요',
  fixing: '리뷰 의견을 반영하는 중이에요',
  pushing: '고친 커밋을 올리는 중이에요',
};

/** PR을 이 세션의 Moda가 이어서 고치기: CI 실패(O6a, docs/허브.md 5w) · 리뷰 의견(O6b, 5x). 켜 둔 PR에만 앱이 커밋을 올린다 */
export function CodeFollow({
  pull,
  chatId,
  items,
  act,
  reload,
  onReviews,
}: {
  pull: CodePull;
  chatId: string;
  items: readonly CodeReviewItem[];
  act: Action;
  reload: () => unknown;
  onReviews: () => void;
}) {
  const set = (name: 'follow' | 'followReviews') => (on: boolean) =>
    void act.run(name, () => api('PATCH', `${PULLS}/${pull.id}`, { [name]: on, chatId }), {
      reload,
    });
  const open = items.filter((i) => i.status !== 'resolved');
  const replies = items.filter((i) => needsReply(i) && i.reply !== '').length;
  return (
    <>
      <Switch
        label="CI가 실패하면 Moda가 이어서 고치기"
        said={ciState(pull)}
        at={pull.follow}
        busy={act.busy !== null}
        onSet={set('follow')}
      />
      <Switch
        label="리뷰 의견이 달리면 Moda가 이어서 고치기"
        said={reviewState(pull)}
        at={pull.review}
        busy={act.busy !== null}
        onSet={set('followReviews')}
      />
      {open.length > 0 && (
        <button type="button" className="ghost small" onClick={onReviews}>
          {replies > 0 ? `답글 초안 ${replies}개 확인하기` : `리뷰 의견 ${open.length}개 보기`}
        </button>
      )}
    </>
  );
}

function Switch({
  label,
  said,
  at,
  busy,
  onSet,
}: {
  label: string;
  said: string | null;
  at: { on: boolean; stop: string | null };
  busy: boolean;
  onSet: (on: boolean) => void;
}) {
  return (
    <>
      <label>
        <input
          type="checkbox"
          checked={at.on}
          disabled={busy}
          onChange={(e) => onSet(e.target.checked)}
        />
        {label}
      </label>
      {said && (
        <p className="note" role="status">
          {said}
        </p>
      )}
      {at.on && at.stop && at.stop !== 'closed' && (
        <button type="button" className="ghost small" disabled={busy} onClick={() => onSet(true)}>
          다시 맡기기
        </button>
      )}
    </>
  );
}

function ciState({ ci, follow }: CodePull): string | null {
  const { on, stop, status, reason, attempt, failed } = follow;
  if (on && stop) return STOPPED[stop] ?? '고친 커밋을 올리지 못해 멈췄어요';
  if (on && status === 'asked') return 'CI가 실패했어요. 하던 일이 끝나면 고쳐요';
  if (on && status === 'fixing') return `${attempt}번째 고치는 중 · ${failed.join(' · ')}`;
  if (on && status === 'pushing') return '고친 커밋을 올리는 중이에요';
  if (on && status === 'held') return heldBy(reason);
  return CI[ci ?? ''] ?? null;
}

function reviewState({ review: { on, stop, status, reason } }: CodePull): string | null {
  if (!on) return null;
  if (stop) return STOPPED[stop] ?? '고친 커밋을 올리지 못해 멈췄어요';
  return status === 'held' ? heldBy(reason) : (REVIEW[status ?? ''] ?? null);
}

const heldBy = (reason: string | null) => HELD[reason ?? ''] ?? HELD.needs_person ?? null;
