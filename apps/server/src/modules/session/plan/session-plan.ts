import { BaseEntity } from '../../platform';
import type { PlanNew, UseNew } from '../session.tables';

/** 누구의 계획인가: Moda의 일(task) 또는 사람의 도구(기기와 그 도구의 세션, F1) */
type PlanWho =
  | { spaceId: string; taskId: string; chatId: string | null }
  | { spaceId: string; deviceId: string; client: string };

/** 기록할 고른 회차 (SessionPlanView.toJSON의 picks와 같은 모양) */
type PickedSpan = { sessionId: string; from: number; to: number; level: string | null };

// context 계획 하나의 기록 (C2, docs/세션.md 10장). 작업 토큰이 부른 session_plan과, 앱이 사람의 도구에 붙인 것(F1)만 남긴다: 무엇을 골랐는지(plans)와
// 지시문에 붙인 회차(uses via prompt). Moda가 session_read로 읽은 구간은 readUse가 한 줄(via read)로 만든다. 둘 다 추가만
export class SessionPlan extends BaseEntity {
  private constructor(
    private readonly plan: PlanNew,
    private readonly spans: readonly PickedSpan[],
  ) {
    super(plan.id, 1);
  }

  static open(
    who: PlanWho,
    said: { request: string; reading: string | null },
    answer: { signals: unknown; picks: readonly PickedSpan[] },
    ms: number,
    now: Date,
  ): SessionPlan {
    return new SessionPlan(
      {
        id: SessionPlan.newId(),
        space_id: who.spaceId,
        ...('taskId' in who
          ? { task_id: who.taskId, chat_id: who.chatId }
          : { device_id: who.deviceId, client_session: who.client }),
        request: said.request,
        reading: said.reading,
        signals: answer.signals,
        picks: answer.picks,
        ms: Math.max(0, Math.round(ms)),
        created_at: now,
      },
      answer.picks,
    );
  }

  /** session_read 한 번이 읽은 구간 (빈 답이면 null: 남길 것이 없다) */
  static readUse(
    who: { spaceId: string; taskId: string; chatId: string | null },
    sessionId: string,
    span: { from: number; to: number } | null,
    now: Date,
  ): UseNew | null {
    if (span === null) return null;
    return {
      id: SessionPlan.newId(),
      space_id: who.spaceId,
      plan_id: null,
      task_id: who.taskId,
      chat_id: who.chatId,
      session_id: sessionId,
      seq_from: span.from,
      seq_to: span.to,
      via: 'read',
      at: now,
    };
  }

  get row(): PlanNew {
    return this.plan;
  }

  /** 지시문(묶음 글)에 들어간 회차마다 한 줄. 예산 밖으로 빠진 회차(level null)는 남기지 않는다 (C3b) */
  get promptUses(): UseNew[] {
    return this.spans
      .filter((s) => s.level !== null)
      .map((s) => ({
        id: SessionPlan.newId(),
        space_id: this.plan.space_id,
        plan_id: this.plan.id,
        task_id: this.plan.task_id ?? null,
        chat_id: this.plan.chat_id ?? null,
        session_id: s.sessionId,
        seq_from: s.from,
        seq_to: s.to,
        via: 'prompt',
        at: this.plan.created_at,
      }));
  }
}
