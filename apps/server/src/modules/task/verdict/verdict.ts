import { BaseEntity, TableEntity } from '../../platform';
import type { ChatReviewVerdict } from '../chat/chat.view';
import { ChatReview } from '../chat/chat-review.policy';
import type { VerdictNew, VerdictRow } from '../task.tables';

// 판정 한 줄 (task.verdicts, 추가만, 2026-11-20 평가가 남는 팀). 검토 루프의 검토 작업 하나가 끝나면 그 회차에 일한
// 바로 아래 에이전트들(없으면 대표)마다 남긴다. 점수는 ChatReview.parse의 평균 · 가장 낮은 점수. 같은 대상의 판정은 target으로 잇는다:
// 대화와 처음 회차(검토 점수에 떨어져 다시 맡긴 회차는 앞 회차를 가리킨다). 신호로만 쓴다: 성적표(AgentRepository.scores)가 읽는다.
// kind inspect(2026-12-02 전의 결재마다 검수)는 지난 줄에만 있다
export class Verdict extends TableEntity<VerdictRow, VerdictNew> {
  static readonly REVIEW = 'review';

  /** 검토 판정의 대상 열쇠: 검토 반영으로 다시 맡긴 회차(fixed)는 앞 회차와 같은 대상이다 */
  static reviewTarget(chatId: string, turn: number, fixed: boolean): string {
    return `review:${chatId}:${fixed ? Math.max(1, turn - 1) : turn}`;
  }

  /** 판정 하나 (판정 작업 · 판정받은 에이전트마다 한 줄) */
  static of(
    spaceId: string,
    judgeTaskId: string,
    agentId: string,
    kind: VerdictRow['kind'],
    target: string,
    round: number,
    review: ChatReviewVerdict,
    now: Date,
  ): Verdict {
    return new Verdict(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        task_id: judgeTaskId,
        agent_id: agentId,
        kind,
        target: target.slice(0, 200),
        round: Math.max(1, round),
        verdict: review.verdict,
        score: review.score,
        low: ChatReview.lowOf(review),
        created_at: now,
      },
      true,
    );
  }

  static restore(row: VerdictRow): Verdict {
    return new Verdict(row);
  }
}
