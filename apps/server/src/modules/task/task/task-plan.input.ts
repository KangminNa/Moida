import { BaseRequest, type RequestFields } from '../../platform';
import { AgentRoles } from '../agent/agent-roles';
import { TaskPlan, type TaskPlanRow } from './task-plan.policy';
import type { DesignStep } from './task-plan.view';

/**
 * MCP set_plan: 설계 (2026-12-08 설계 먼저: 왜 · 단계마다 누가 · 무엇을 · 왜 · 목표) · 완료 조건 · 하지 말 것
 * (2026-11-20 큰 일은 계획 먼저) · 일 장부의 사실 · 추측 (Moda 2 S4a)
 */
export class SetPlanInput extends BaseRequest {
  private constructor(readonly plan: TaskPlanRow) {
    super();
  }

  static from(raw: unknown): SetPlanInput {
    return BaseRequest.read(raw, (f) => {
      const list = (name: string, max: number) =>
        (f.optionalTextList(name, max, TaskPlan.LINE_MAX) ?? [])
          .map((line) => line.trim())
          .filter(Boolean);
      const design = f.nestedList('steps', TaskPlan.STEPS_MAX).map((s) => SetPlanInput.step(s));
      return new SetPlanInput({
        why: (f.optionalText('why', TaskPlan.LINE_MAX) ?? '').trim(),
        steps: design.map((s) => TaskPlan.stepLine(s)),
        design,
        criteria: list('criteria', TaskPlan.CRITERIA_MAX),
        mustNot: list('must_not', TaskPlan.MUST_NOT_MAX),
        facts: list('facts', TaskPlan.FACTS_MAX),
        guesses: list('guesses', TaskPlan.GUESSES_MAX),
      });
    });
  }

  /** 단계 하나: role은 역할 에이전트의 열쇠 (agent-roles.json), 없으면 Moda가 직접 */
  private static step(f: RequestFields): DesignStep {
    const role = f.optionalText('role', 40);
    if (role !== null && !AgentRoles.find(role)) f.reject('role', `모르는 역할이에요: ${role}`);
    return {
      role,
      what: f.text('what', TaskPlan.LINE_MAX).trim(),
      why: f.text('why', TaskPlan.LINE_MAX).trim(),
      goal: (f.optionalTextList('goal', TaskPlan.GOAL_MAX, TaskPlan.LINE_MAX) ?? [])
        .map((g) => g.trim())
        .filter(Boolean),
    };
  }
}
