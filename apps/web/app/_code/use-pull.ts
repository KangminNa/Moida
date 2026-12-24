import type { CodeShip } from '../_hub/types';
import { api } from '../_lib/client-api';
import { type LiveValue, useLiveValue } from '../_lib/use-live';
import type { CodePull, CodePullList, CodeReviewList } from '../_task/types';
import { useFresh } from './use-fresh';

export const PULLS = '/api/p/code-github/pulls';

/** 이 폴더의 브랜치로 연 PR과 거기 달린 리뷰 의견. 머지한 PR은 폴더에 새 커밋이 없을 때만 */
export type BranchPull = {
  /** 아직 읽지 못했으면 null */
  readonly pulls: CodePullList | null;
  readonly pull: CodePull | null;
  /** GitHub의 owner/이름. 다른 곳의 저장소면 null */
  readonly github: string | null;
  readonly reviews: LiveValue<CodeReviewList>;
  readonly reload: () => Promise<unknown>;
};

export function useBranchPull(ship: CodeShip | null): BranchPull {
  const list = ship?.branch ? `${PULLS}?branch=${encodeURIComponent(ship.branch)}` : null;
  const pulls = useLiveValue<CodePullList>(
    list ?? '',
    () => (list ? api('GET', list) : Promise.resolve({ ok: true, data: { pulls: [] } })),
    null,
  );
  const github = ship?.repo?.host.toLowerCase() === 'github.com' ? ship.repo.name : null;
  const here = (pulls.data?.pulls ?? []).filter(
    (p) =>
      p.branch === ship?.branch &&
      github !== null &&
      p.url.toLowerCase().startsWith(`https://github.com/${github.toLowerCase()}/pull/`),
  );
  const pull =
    here.find((p) => p.status === 'open' || p.status === 'merging') ??
    here.find((p) => p.status === 'merged' && p.headSha === ship?.head) ??
    null;
  const items = pull && `${PULLS}/${pull.id}/review-items`;
  const reviews = useLiveValue<CodeReviewList>(
    items ?? '',
    () => (items ? api('GET', items) : Promise.resolve({ ok: true, data: { items: [] } })),
    null,
  );
  const reload = () => Promise.all([pulls.reload(), reviews.reload()]);
  // 따라가는 PR과 올리는 중인 답글은 사람이 누르지 않아도 상태가 바뀐다
  const going =
    (pull !== null &&
      (pull.status === 'merging' ||
        (pull.status === 'open' &&
          ((pull.follow.on && !pull.follow.stop) ||
            (pull.review.on && !pull.review.stop) ||
            pull.mergePlan?.status === 'waiting')))) ||
    (reviews.data?.items.some((i) => i.replyStatus === 'asked') ?? false);
  useFresh(reload, going);
  return { pulls: pulls.data, pull, github, reviews, reload };
}
