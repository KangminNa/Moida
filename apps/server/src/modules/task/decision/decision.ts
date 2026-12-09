import { BaseEntity, RuleViolation, TableEntity } from '../../platform';
import type { DecisionKind, DecisionNew, DecisionRow } from '../task.tables';
import { DecisionView } from './decision.view';

/** 판단이 내려진 자리: 공간 · 대화 · 작업 · 판단한 에이전트 (서버가 대신 정하면 null) */
export interface DecisionPlace {
  readonly spaceId: string;
  readonly chatId: string | null;
  readonly taskId: string | null;
  readonly agentId: string | null;
}

// 판단 한 줄 (task.decisions, 추가만, 2026-12-09 사용자 "Moda가 성장하고 기록이 남고"). 무엇을 왜 정했고 무엇을 버렸는지.
// 맡기기(delegate) · Moda의 승인(approve) · 요청 끝내기(stop)는 서버가 그 동작과 같은 트랜잭션에서, 나머지(note)는 에이전트가 남긴다.
// 줄은 고치지 않고 결과 점수는 DecisionOutcome으로 따로 붙는다
export class Decision extends TableEntity<DecisionRow, DecisionNew> {
  static readonly REASON_MAX = 2000;
  static readonly REJECTED_MAX = 10;
  static readonly CODE_MAX = 60;
  /** 까닭 코드: 소문자로 시작하는 영문 · 숫자 · 밑줄 (DB CHECK와 같다) */
  private static readonly CODE = /^[a-z][a-z0-9_]{0,59}$/;
  /** 까닭을 적지 않은 판단 */
  static readonly UNSTATED = 'unstated';

  static open(
    at: DecisionPlace,
    kind: DecisionKind,
    code: string | null,
    what: { choice?: unknown; rejected?: readonly unknown[]; reason?: string },
    now: Date,
  ): Decision {
    const reason = (what.reason ?? '').trim();
    if (reason.length > Decision.REASON_MAX)
      throw new RuleViolation(`판단의 까닭은 ${Decision.REASON_MAX}자까지예요`);
    const rejected = what.rejected ?? [];
    if (rejected.length > Decision.REJECTED_MAX)
      throw new RuleViolation(`버린 안은 ${Decision.REJECTED_MAX}개까지예요`);
    return new Decision(
      {
        id: BaseEntity.newId(),
        space_id: at.spaceId,
        chat_id: at.chatId,
        task_id: at.taskId,
        agent_id: at.agentId,
        kind,
        code: Decision.codeOf(code),
        choice: what.choice ?? {},
        rejected,
        reason,
        created_at: now,
      },
      true,
    );
  }

  /** 까닭 코드를 고른다: 비었으면 unstated, 모양이 틀리면 422 */
  static codeOf(code: string | null): string {
    const value = (code ?? '').trim().toLowerCase();
    if (value === '') return Decision.UNSTATED;
    if (!Decision.CODE.test(value))
      throw new RuleViolation(
        `까닭 코드는 영문 소문자로 시작하는 ${Decision.CODE_MAX}자 안의 영문 · 숫자 · 밑줄이에요`,
      );
    return value;
  }

  static restore(row: DecisionRow): Decision {
    return new Decision(row);
  }

  view(): DecisionView {
    return new DecisionView(this.row);
  }
}
