import { RuleViolation } from '../../platform';
import { ProgressLedger } from './progress-ledger.policy';
import type { DesignStep } from './task-plan.view';

/** 계획 하나 (작업의 payload.plan에 함께 적는 칸) */
export interface TaskPlanRow {
  /** 왜 하는지 (2026-12-08 설계 먼저): 관리자 요청을 한 줄로 */
  why?: string;
  /** 단계의 한 줄 (러너 · 소식이 읽는다). 설계가 있으면 설계에서 만든다 */
  steps: readonly string[];
  /** 설계의 단계 (2026-12-08): delegate_task의 하위 일은 이 번호(step)를 가리킨다 (DelegationPolicy.assertDesigned) */
  design?: readonly DesignStep[];
  criteria: readonly string[];
  mustNot: readonly string[];
  /** 일 장부 (Moda 2 S4a, docs/운영.md 4장): 확인한 사실(출처와 함께) · 추측(확인할 방법과 함께). 다시 세울 때 바꿀 수 있다 */
  facts?: readonly string[];
  guesses?: readonly string[];
}

// 큰 일은 계획 먼저 (2026-11-20, ECC의 "만드는 쪽은 완료 조건을 고치지 못한다"): 일을 맡은 에이전트가 하위 작업을 나눠
// 맡기기 전에 set_plan으로 단계 · 완료 조건 · 하지 말 것을 한 번 정한다. 서버가 작업의 payload.plan에 고정해 두어 다시 정할 수
// 없고, 검토 · 검수 지시문이 그 완료 조건 · 하지 말 것을 그대로 받는다(일한 팀의 답이 조건을 바꿔 말해도 계획의 문장으로).
// 깨어난 일에도 러너가 다시 보인다 (apps/runner JobPlan). 상태 없음
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 규칙 한 곳. 작업 · 결과 결재 · 검수가 함께 쓴다
export class TaskPlan {
  static readonly STEPS_MAX = 8;
  static readonly CRITERIA_MAX = 8;
  static readonly MUST_NOT_MAX = 5;
  static readonly FACTS_MAX = 8;
  static readonly GUESSES_MAX = 6;
  static readonly LINE_MAX = 200;
  static readonly GOAL_MAX = 3;
  private static readonly NOTE_MAX = 2000;

  /**
   * 계획을 적은 payload. 이미 정했으면 RuleViolation (완료 조건은 바꿀 수 없다).
   * 진행 장부의 진전 없음이 이어졌으면(ProgressLedger.replanDue, 2026-11-28) 단계 · 하지 말 것만 다시 정한다:
   * 완료 조건은 비우거나 처음 것 그대로 적어야 하고 처음 것을 둔다
   */
  static declare(
    payload: Readonly<Record<string, unknown>>,
    plan: TaskPlanRow,
  ): Record<string, unknown> {
    const before = TaskPlan.of(payload);
    if (before !== null) return TaskPlan.redeclare(payload, before, plan);
    if (plan.criteria.length === 0) throw new RuleViolation('완료 조건을 하나 이상 적어 주세요');
    TaskPlan.assertDesign(plan);
    return { ...payload, plan: { ...plan } };
  }

  /** declare로 저장될 계획(다시 세웠으면 처음 완료 조건)과 다시 세웠는지 (set_plan의 답 · 소식) */
  static declared(
    payload: Readonly<Record<string, unknown>>,
    plan: TaskPlanRow,
  ): { plan: TaskPlanRow; again: boolean } {
    const next = TaskPlan.declare(payload, plan);
    return { plan: TaskPlan.of(next) ?? plan, again: TaskPlan.of(payload) !== null };
  }

  private static redeclare(
    payload: Readonly<Record<string, unknown>>,
    before: TaskPlanRow,
    plan: TaskPlanRow,
  ): Record<string, unknown> {
    // 검토 루프가 방법을 바꾸라고 연 회차(payload.chat.replan)도 단계를 다시 세운다 (완료 조건은 그대로)
    const replanRound = (payload.chat as { replan?: unknown } | undefined)?.replan === true;
    if (!replanRound && !ProgressLedger.replanDue(payload))
      throw new RuleViolation(
        `계획은 한 번만 정해요 (완료 조건은 바꿀 수 없어요). 진전 없음이 ${ProgressLedger.STALL_LIMIT}번 이어지면 단계를 다시 정해요`,
      );
    const same = plan.criteria.join('\n') === before.criteria.join('\n');
    if (plan.criteria.length > 0 && !same)
      throw new RuleViolation(
        '다시 세울 때도 완료 조건은 그대로예요 (criteria를 비우거나 처음 것 그대로)',
      );
    TaskPlan.assertDesign(plan);
    const next = {
      why: plan.why ?? before.why,
      steps: plan.steps,
      design: plan.design,
      criteria: before.criteria,
      mustNot: plan.mustNot,
      facts: plan.facts ?? [],
      guesses: plan.guesses ?? [],
    };
    return ProgressLedger.replanned({ ...payload, plan: next });
  }

  /** 설계 (2026-12-08 설계 먼저): 왜 하는지 한 줄과 단계마다 누가 · 무엇을 · 왜 · 목표가 있어야 한다 */
  private static assertDesign(plan: TaskPlanRow): void {
    if (!plan.why?.trim()) throw new RuleViolation('why에 왜 하는지 한 줄을 적어 주세요');
    const design = plan.design ?? [];
    if (design.length === 0)
      throw new RuleViolation('steps에 단계를 하나 이상 적어 주세요 (누가 · 무엇을 · 왜 · 목표)');
    const bad = design.findIndex((s) => !s.what.trim() || !s.why.trim() || s.goal.length === 0);
    if (bad >= 0)
      throw new RuleViolation(`${bad + 1}단계에 무엇을 · 왜 · 목표(goal)를 모두 적어 주세요`);
  }

  /** 설계의 단계 한 줄 (러너 · 소식): "역할: 무엇을 — 왜" */
  static stepLine(step: DesignStep): string {
    return `${step.role ? `${step.role}: ` : ''}${step.what} — ${step.why}`.slice(
      0,
      TaskPlan.LINE_MAX,
    );
  }

  /** 설계의 n번째 단계 (1부터). 설계가 없거나 번호가 밖이면 null */
  static stepOf(payload: unknown, n: number): DesignStep | null {
    return TaskPlan.of(payload)?.design?.[n - 1] ?? null;
  }

  /** 작업에 정해 둔 계획. 없거나 모양이 틀리면 null */
  static of(payload: unknown): TaskPlanRow | null {
    const plan = (payload as { plan?: unknown } | null)?.plan as Partial<TaskPlanRow> | undefined;
    if (!plan || !Array.isArray(plan.criteria) || plan.criteria.length === 0) return null;
    const texts = (v: unknown) =>
      Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
    const design = Array.isArray(plan.design)
      ? plan.design.map((raw) => {
          const d = (raw ?? {}) as Partial<DesignStep>;
          return {
            role: typeof d.role === 'string' ? d.role : null,
            what: typeof d.what === 'string' ? d.what : '',
            why: typeof d.why === 'string' ? d.why : '',
            goal: texts(d.goal),
          };
        })
      : undefined;
    return {
      ...(typeof plan.why === 'string' ? { why: plan.why } : {}),
      steps: texts(plan.steps),
      ...(design ? { design } : {}),
      criteria: texts(plan.criteria),
      mustNot: texts(plan.mustNot),
      facts: texts(plan.facts),
      guesses: texts(plan.guesses),
    };
  }

  /**
   * 대화의 회차들(오래된 것부터)에서 판정에 쓸 계획: 마지막 회차부터 다시 맡긴 회차(payload.chat.fix)를 거슬러 그 줄의
   * 처음 회차까지 가며, 그 가운데 가장 먼저 정한 계획. 다시 맡긴 회차가 새로 정해도 처음 완료 조건으로 판정한다
   */
  static inTurns(turns: readonly { payload: unknown }[]): TaskPlanRow | null {
    let found: TaskPlanRow | null = null;
    for (const turn of [...turns].reverse()) {
      found = TaskPlan.of(turn.payload) ?? found;
      if ((turn.payload as { chat?: { fix?: unknown } } | null)?.chat?.fix !== true) break;
    }
    return found;
  }

  /** 검토 · Moda 판단 지시문의 자리 (계획이 없으면 모두 null). guesses: 일 장부의 추측 (확인하지 못했으면 근거가 아니다) */
  static fields(plan: TaskPlanRow | null): {
    criteria: string | null;
    mustNot: string | null;
    guesses: string | null;
  } {
    const list = (lines: readonly string[]) => lines.map((l) => `- ${l}`).join('\n') || null;
    return {
      criteria: plan ? list(plan.criteria) : null,
      mustNot: plan ? list(plan.mustNot) : null,
      guesses: plan ? list(plan.guesses ?? []) : null,
    };
  }

  /** 대화의 소식 한 줄 (관리자가 계획을 바로 본다). 소식의 길이(2,000자)를 넘으면 자른다 */
  static note(plan: TaskPlanRow, again = false): string {
    const block = (head: string, lines: readonly string[]) =>
      lines.length > 0 ? [head, ...lines.map((l) => `- ${l}`)].join('\n') : '';
    return [
      again ? '설계를 다시 세웠어요 (완료 조건은 그대로)' : '설계를 정했어요',
      plan.why ? `왜: ${plan.why}` : '',
      block('단계', plan.steps),
      block('완료 조건', plan.criteria),
      block('하지 말 것', plan.mustNot),
      block('확인한 사실', plan.facts ?? []),
      block('추측', plan.guesses ?? []),
    ]
      .filter(Boolean)
      .join('\n')
      .slice(0, TaskPlan.NOTE_MAX);
  }
}
