import type { Work } from '../../../apps/server/src/plugin-api';
import type { MergePlanReason, PullRepairKind, PullRow } from './tables';

// 이어 고치기의 알림 글 (O6a · O6b). 화면의 멈춘 까닭(web CodeFollow)과 같은 뜻을 쓴다
/** 고친 커밋을 사람이 보고 올려야 하는 까닭 */
const HELD: Readonly<Record<string, string>> = {
  needs_person: '테스트나 CI 설정이 바뀌었어요',
  unpushed: '올리지 않은 다른 커밋이 함께 있어요',
};
const WHY: Readonly<Record<string, string>> = {
  not_code: '취소됐거나 시간을 넘긴 검사예요. GitHub에서 다시 돌려 주세요',
  base_failing: '기준 브랜치에서도 떨어지는 검사예요',
  same_failure: '고친 뒤에도 같은 검사가 똑같이 떨어졌어요',
  limit: '세 번 고쳤지만 아직 통과하지 않았어요',
  review_limit: '리뷰 의견을 열 번 반영했어요. 이어서 맡기려면 다시 켜 주세요',
  unreadable: 'GitHub에서 리뷰 의견을 읽지 못했어요. 토큰의 Pull requests 권한을 확인해 주세요',
  closed: '닫혔거나 머지된 PR이에요',
  gone: 'PR을 연 세션이 그 컴퓨터의 폴더에서 일하지 않아요',
  turn_failed: '고치던 일이 끝나지 못했어요',
  nothing_new: 'Moda가 커밋한 것이 없어요. 세션의 답을 확인해 주세요',
  old_app: '그 컴퓨터의 Moida 앱을 새 버전으로 올려 주세요',
  push_login: '그 컴퓨터의 git이 GitHub에 로그인하지 못했어요',
  push_behind: 'PR 브랜치에 그 컴퓨터에 없는 커밋이 있어요',
  other_branch: '그 폴더가 PR의 브랜치에 있지 않아요',
  moved: '그 폴더의 커밋이 PR과 이어지지 않아요',
};
const PLAN: Readonly<Record<MergePlanReason, string>> = {
  person: '',
  other_commit: '예약한 뒤 다른 커밋이 올라왔어요. 보고 다시 예약해 주세요',
  other_base:
    '합칠 브랜치가 저장소의 기준 브랜치가 아니에요. GitHub에서 바꾼 뒤 다시 예약해 주세요',
  held: '고친 커밋을 보고 다시 예약해 주세요',
  stopped: '이어 고치기가 멈췄어요',
  conflict: '기준 브랜치와 충돌해요. 충돌을 푼 뒤 다시 예약해 주세요',
  closed: '닫혔거나 이미 머지된 PR이에요',
  refused: 'GitHub가 머지를 거절했어요',
  unreadable: 'GitHub에서 PR을 읽지 못했어요. 토큰을 확인해 주세요',
  expired: '7일 안에 머지할 수 없었어요',
};
/** 이어 고치기가 멈추며 예약도 끝났을 때 붙인다 */
const ALSO = '. 머지 예약도 취소했어요';

function tell(work: Work, pull: PullRow, title: string, body: string): Promise<void> {
  if (!pull.chat_id) return Promise.resolve();
  const name = pull.title ? ` ${pull.title}` : '';
  return work.follow.tell(pull.space_id, pull.chat_id, {
    title: `${title} · PR #${pull.number}${name}`,
    body,
    key: pull.id,
  });
}

export const tellStopped = (
  work: Work,
  pull: PullRow,
  kind: PullRepairKind,
  why: string,
  planned: boolean,
) =>
  tell(
    work,
    pull,
    kind === 'ci' ? 'CI 고치기를 멈췄어요' : '리뷰 의견 고치기를 멈췄어요',
    `${WHY[why] ?? '고친 커밋을 올리지 못했어요'}${planned ? ALSO : ''}`,
  );

export const tellAnswered = (work: Work, pull: PullRow, count: number) =>
  tell(
    work,
    pull,
    `리뷰 의견 ${count}개를 처리했어요`,
    '변경 탭에서 답글을 보고 GitHub에 남겨 주세요',
  );

export const tellHeld = (work: Work, pull: PullRow, why: string, planned: boolean) =>
  tell(
    work,
    pull,
    '고친 것을 확인해 주세요',
    `${HELD[why] ?? HELD.needs_person}. 변경 탭에서 보고 올려 주세요${planned ? ALSO : ''}`,
  );

export const tellPassed = (work: Work, pull: PullRow) =>
  tell(work, pull, 'CI가 통과했어요', '이제 머지할 수 있어요');

export const tellMerged = (work: Work, pull: PullRow) =>
  tell(work, pull, 'PR을 머지했어요', '예약한 대로 머지했어요');

export const tellPlanEnded = (
  work: Work,
  pull: PullRow,
  reason: MergePlanReason,
  error: string | null = null,
) => tell(work, pull, '머지 예약이 취소됐어요', error ? `${PLAN[reason]}: ${error}` : PLAN[reason]);
