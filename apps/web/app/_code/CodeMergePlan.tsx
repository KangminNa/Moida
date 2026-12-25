'use client';

import { api } from '../_lib/client-api';
import type { Action } from '../_lib/use-action';
import type { CodePull } from '../_task/types';
import { PULLS } from './use-pull';

const ENDED: Readonly<Record<string, string>> = {
  other_commit: '예약한 뒤 다른 커밋이 올라와 취소했어요',
  other_base: '합칠 브랜치가 저장소의 기준 브랜치가 아니라 취소했어요',
  held: '고친 커밋을 확인해야 해서 취소했어요. 변경을 보고 다시 예약해 주세요',
  stopped: '이어 고치기가 멈춰 취소했어요',
  conflict: '기준 브랜치와 충돌해 취소했어요',
  closed: 'GitHub에서 닫혔거나 이미 머지된 PR이에요',
  unreadable: 'GitHub에서 PR을 읽지 못해 취소했어요. 토큰을 확인해 주세요',
  expired: '7일 안에 머지할 수 없어 취소했어요',
};
const RULE = [
  'CI가 통과하고 리뷰 의견이 모두 해결되면 서버가 머지해요.',
  'Moda가 이어서 고친 커밋도 함께 머지하고, 다른 커밋이 올라오면 예약을 취소해요.',
].join('\n');

/** 머지 예약 (O6c, docs/허브.md 5y): 사람이 지금 보이는 커밋을 예약하면 조건을 갖춘 뒤 서버가 머지한다 */
export function CodeMergePlan({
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
  const plan = pull.mergePlan;
  // 코드 작업이 연 PR은 승인 화면에서 머지한다
  if (pull.taskId) return null;
  if (pull.status === 'merged') return <p role="status">머지했어요</p>;
  if (pull.status === 'merging') return <p role="status">머지하는 중이에요</p>;

  if (plan?.waiting)
    return (
      <div className="code-ship-plan">
        <p role="status">
          <strong>머지 예약됨</strong>
          <span>{waitingFor(plan.waiting)}</span>
        </p>
        <button
          type="button"
          className="ghost small"
          disabled={act.busy !== null}
          onClick={() =>
            void act.run('plan', () => api('POST', `${PULLS}/${pull.id}/merge-plan/cancel`), {
              done: '예약을 취소했어요',
              reload,
            })
          }
        >
          예약 취소
        </button>
      </div>
    );

  const ended = plan?.status === 'canceled' && plan.reason !== 'person' ? plan.reason : null;
  return (
    <>
      {ended && (
        <p className="note" role="status">
          {ended === 'refused'
            ? `GitHub가 머지를 거절해 취소했어요${pull.mergeError ? `: ${pull.mergeError}` : ''}`
            : ENDED[ended]}
        </p>
      )}
      <button
        type="button"
        className="cta small"
        disabled={act.busy !== null}
        onClick={() => {
          if (!window.confirm(`${named(pull)}\n\n${RULE}`)) return;
          void act.run(
            'plan',
            () => api('POST', `${PULLS}/${pull.id}/merge-plan`, { headSha: pull.headSha, chatId }),
            { done: '머지를 예약했어요', reload },
          );
        }}
      >
        {ended ? '다시 예약' : '준비되면 머지'}
      </button>
    </>
  );
}

/** 무엇을 머지하는지: 제목 · 브랜치 · 예약하는 커밋 */
const named = ({ number, title, branch, headSha }: CodePull) =>
  [`PR #${number}을 머지할까요?`, '', title, `${branch} · 커밋 ${headSha.slice(0, 7)}`]
    .filter((line) => line !== null)
    .join('\n');

function waitingFor(waiting: { for: string; count: number }): string {
  if (waiting.for === 'opinions') return `해결되지 않은 리뷰 의견 ${waiting.count}개`;
  if (waiting.for === 'fixing') return 'Moda가 고치는 중';
  if (waiting.for === 'ci_failed') return 'CI 실패. 통과하면 머지해요';
  if (waiting.for === 'ci') return 'CI를 기다리는 중';
  return 'GitHub에서 확인하는 중';
}
