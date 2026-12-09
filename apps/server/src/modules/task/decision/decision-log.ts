import type { Sql } from '../../platform';
import type { ReviewTrail } from '../chat/chat.view';
import type { SubtaskOrder } from '../task/subtask-order.input';
import { Task } from '../task/task';
import { TaskRepository } from '../task/task.repository';
import type { DecisionKind } from '../task.tables';
import { Decision, type DecisionPlace } from './decision';
import { DecisionOutcomeRepository, DecisionRepository } from './decision.repository';
import { DecisionOutcome } from './decision-outcome';

/**
 * 판단 남기기와 점수 붙이기 (2026-12-09): 맡기기 · Moda의 승인 · 요청 끝내기 · 결과 카드가 부르는 쪽의 트랜잭션에서 쓴다.
 * 대화를 모르면 작업의 맨 위에서 찾는다 (TaskRepository.chatOf)
 */
export class DecisionLog {
  constructor(private readonly tx: Sql) {}

  async record(
    at: Omit<DecisionPlace, 'chatId'> & { readonly chatId?: string | null },
    kind: DecisionKind,
    code: string | null,
    what: { choice?: unknown; rejected?: readonly unknown[]; reason?: string },
    now: Date,
  ): Promise<Decision> {
    const chatId =
      at.chatId !== undefined
        ? at.chatId
        : at.taskId === null
          ? null
          : await new TaskRepository(this.tx).chatOf(at.taskId);
    const decision = Decision.open({ ...at, chatId }, kind, code, what, now);
    await new DecisionRepository(this.tx).save(decision);
    return decision;
  }

  /** 맡기기의 판단 (TaskService.delegate): 누구에게 무엇을 맡겼고 왜인지. 까닭 이름이 없으면 unstated */
  delegated(
    at: Omit<DecisionPlace, 'chatId'>,
    orders: readonly SubtaskOrder[],
    why: { readonly whyCode: string | null; readonly why: string | null },
    now: Date,
  ): Promise<Decision> {
    const choice = orders.map((s) => ({
      title: s.fields.title,
      kind: s.fields.kind ?? Task.GENERAL,
      to: s.toAgentId,
    }));
    return this.record(at, 'delegate', why.whyCode, { choice, reason: why.why ?? '' }, now);
  }

  /**
   * 요청의 결과 카드가 나왔다: 그 대화의 점수 없는 판단마다 검토 점수를 붙인다. 두 번 불려도 한 번.
   * 점수는 가장 나은 회차에서 통과한 단계의 몫(0~100), 검토 루프가 없었으면 null
   */
  async scoreChat(
    spaceId: string,
    chatId: string,
    trail: ReviewTrail | null,
    now: Date,
  ): Promise<void> {
    const ids = await new DecisionRepository(this.tx).unscoredIn(spaceId, chatId);
    const stages = trail?.rounds[trail.best ?? trail.rounds.length - 1] ?? [];
    const score =
      stages.length === 0 ? null : (100 * stages.filter((s) => s.ok).length) / stages.length;
    const note = trail === null ? 'card' : trail.passed ? 'passed' : (trail.stopped ?? 'failed');
    const outcomes = new DecisionOutcomeRepository(this.tx);
    for (const id of ids)
      await outcomes.save(DecisionOutcome.open(spaceId, id, score, 'review', note, now));
  }
}
