import { Injectable } from '@nestjs/common';
import { type Actor, BaseService, Forbidden, type Sql, SystemActor } from '../../platform';
import { ChatRepository } from '../chat/chat.repository';
import type { ChatReviewVerdict } from '../chat/chat.view';
import { ChatResult } from '../chat/chat-result.policy';
import { ChatReview } from '../chat/chat-review.policy';
import { LessonMarks } from '../skill-lesson/lesson-marks.policy';
import { SkillLessonRepository } from '../skill-lesson/skill-lesson.repository';
import { Task } from '../task/task';
import { Verdict } from './verdict';
import { VerdictRepository } from './verdict.repository';

// 판정 남기기 (2026-11-20 평가가 남는 팀): 검토 루프의 검토 작업이 끝나면(완료) 그 판정을 점수와 함께 쌓는다 (신호로만, Moda 2 S4a).
// 판정에 따라 다음을 정하는 일(ChatResultService)과 따로 돈다: 기록일 뿐이라 늦거나 빠져도 결재 흐름은 같다.
// 두 번 불려도 판정 작업마다 한 번이다 (VerdictRepository.judged + UNIQUE(task_id, agent_id))
@Injectable()
export class VerdictService extends BaseService {
  /** 작업 하나가 끝났다. 끝난 검토 작업이 아니면 아무것도 하지 않는다 */
  async record(actor: Actor, spaceId: string, taskId: string): Promise<number> {
    if (!(actor instanceof SystemActor)) throw new Forbidden('system');
    const now = new Date();
    return this.transaction(async (tx) => {
      const verdicts = new VerdictRepository(tx);
      const judge = await new ChatRepository(tx).placeOf(taskId);
      const chat = (
        judge?.payload as {
          chat?: { chatId?: unknown; turn?: unknown; review?: unknown; accept?: unknown };
        }
      )?.chat;
      // 대표 확인(2026-11-29 전달 전 검토)은 대표가 자기 회차를 본 것이라 성적에 쌓지 않는다
      if (!judge || judge.status !== Task.DONE || chat?.review !== true || chat.accept === true)
        return 0;
      if (await verdicts.judged(spaceId, taskId)) return 0;
      const text = ChatResult.textOf(judge.result);
      const review = ChatReview.parse(text);
      const rows: Verdict[] = [];
      // 판정받은 일은 그 회차: 그 아래가 따른 스킬의 교훈을 센다 (Moida 2 S4c)
      let judged: string | null = null;
      if (typeof chat.chatId === 'string' && typeof chat.turn === 'number') {
        const turn = await verdicts.turnOf(spaceId, chat.chatId, chat.turn);
        if (!turn) return 0;
        const fixBy = (turn.payload as { chat?: { fixBy?: unknown } } | null)?.chat?.fixBy;
        const fixed = fixBy === ChatResult.BY_REVIEW;
        judged = turn.id;
        const target = Verdict.reviewTarget(chat.chatId, chat.turn, fixed);
        const members =
          turn.members.length > 0 ? turn.members : turn.agent_id ? [turn.agent_id] : [];
        for (const agentId of members)
          rows.push(
            Verdict.of(
              spaceId,
              taskId,
              agentId,
              Verdict.REVIEW,
              target,
              fixed ? 2 : 1,
              review,
              now,
            ),
          );
      }
      for (const row of rows) await verdicts.save(row);
      if (judged !== null)
        await VerdictService.markLessons(tx, spaceId, taskId, judged, review, text);
      return rows.length;
    });
  }

  /** 판정 하나로 교훈을 센다: 검토자가 적은 표시, 통과면 따른 교훈마다 도움 (LessonMarks.ofVerdict) */
  private static async markLessons(
    tx: Sql,
    spaceId: string,
    judgeTaskId: string,
    judged: string,
    review: ChatReviewVerdict,
    text: string,
  ): Promise<void> {
    const lessons = new SkillLessonRepository(tx);
    const marks = LessonMarks.ofVerdict(
      await lessons.followedIn(spaceId, judged),
      review.verdict === ChatReview.PASS,
      LessonMarks.fromReview(text),
    );
    await lessons.mark(spaceId, LessonMarks.verdictSource(judgeTaskId), marks, judged);
  }
}
