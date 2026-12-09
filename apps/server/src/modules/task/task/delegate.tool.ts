import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { AgentRoles } from '../agent/agent-roles';
import { ModelTier } from '../agent/model-tier.policy';
import { Engines } from '../ai/engines';
import { Decision } from '../decision/decision';
import { CodeScope } from './code-scope';
import type { DelegatedView } from './delegated.view';
import { DelegationPolicy } from './delegation.policy';
import { SubtaskOrder } from './subtask-order.input';
import { WaitSubtasksInput } from './subtask-wait.input';
import { SubtaskWait } from './subtask-wait.policy';
import { Task } from './task';
import { DelegateTaskInput } from './task.input';
import { TaskService } from './task.service';
import { TaskBrief } from './task-brief.policy';
import { SetPlanInput } from './task-plan.input';
import { TaskPlan } from './task-plan.policy';
import { TaskPlanService } from './task-plan.service';
import type { PlanSetView } from './task-plan.view';
import { TaskRefs } from './task-refs.policy';

// MCP 도구 delegate_task: 에이전트가 바로 아래 팀에게 하위 작업을 맡긴다 (에이전트 조직, 객체설계 13장).
// 작업 토큰으로만 부른다. 누가 어느 작업에서 맡기는지는 입력이 아니라 토큰에서 나온다.
// 받는 쪽 · 종류 · 한도는 코드가 막고, 무엇을 나눠 누구에게 맡길지는 AI가 정한다.
@Injectable()
export class DelegateTaskTool extends BaseTool {
  readonly name = 'delegate_task';
  readonly scope = Actor.AGENT;
  readonly readOnly = false;
  override readonly idempotent = true;
  readonly inputSchema = {
    properties: {
      subtasks: {
        type: 'array',
        minItems: 1,
        maxItems: DelegationPolicy.DELEGATE_AT_ONCE,
        items: {
          type: 'object',
          properties: {
            request_id: {
              type: 'string',
              maxLength: 200,
            },
            to_agent_id: { type: 'string', format: 'uuid' },
            step: { type: 'integer', minimum: 1, maximum: TaskPlan.STEPS_MAX },
            role: { type: 'string', enum: [...AgentRoles.KEYS] },
            kind: {
              type: 'string',
              enum: [...Task.DELEGABLE],
            },
            title: { type: 'string', maxLength: 200 },
            instruction: {
              type: 'string',
              maxLength: 20000,
            },
            target_kind: { type: 'string', maxLength: 40 },
            target_id: { type: 'string', format: 'uuid' },
            target_version: { type: 'integer', minimum: 0 },
            paths: {
              type: 'array',
              minItems: 1,
              maxItems: CodeScope.PATHS_MAX,
              items: { type: 'string', maxLength: CodeScope.PATH_MAX },
            },
            refs: {
              type: 'array',
              maxItems: TaskRefs.MAX,
              items: { type: 'string', maxLength: 2000 },
            },
            deliver: { type: 'string', maxLength: SubtaskOrder.DELIVER_MAX },
            after: {
              type: 'array',
              maxItems: SubtaskOrder.AFTER_MAX,
              items: { type: 'string', maxLength: 200 },
            },
            model: { type: 'string', enum: [...ModelTier.CHOICES] },
            engine: { type: 'string', enum: [...Engines.names()] },
            route: { type: 'string', enum: [...SubtaskOrder.ROUTES] },
            verify: { type: 'boolean' },
            work_item_id: { type: 'string', format: 'uuid' },
            room_id: { type: 'string', format: 'uuid' },
            goal: { type: 'string', maxLength: TaskBrief.GOAL_MAX },
            done_when: {
              type: 'array',
              maxItems: TaskBrief.DONE_MAX,
              items: { type: 'string', maxLength: TaskBrief.LINE_MAX },
            },
            must_not: {
              type: 'array',
              maxItems: TaskBrief.MUST_NOT_MAX,
              items: { type: 'string', maxLength: TaskBrief.LINE_MAX },
            },
            tools: {
              type: 'array',
              maxItems: TaskBrief.TOOLS_MAX,
              items: { type: 'string', maxLength: TaskBrief.TOOL_MAX },
            },
            fresh_days: { type: 'integer', minimum: 1, maximum: TaskBrief.FRESH_MAX },
          },
          required: ['request_id', 'title', 'instruction'],
        },
      },
      wait_minutes: { type: 'integer', minimum: 1, maximum: SubtaskWait.MINUTES_MAX },
      why_code: { type: 'string', maxLength: Decision.CODE_MAX },
      why: { type: 'string', maxLength: Decision.REASON_MAX },
    },
    required: ['subtasks'],
  };

  constructor(private readonly tasks: TaskService) {
    super();
  }

  /** 작업은 하위 작업을 기다리므로 에이전트는 여기서 멈춘다 */
  async handle(actor: Actor, raw: unknown): Promise<DelegatedView> {
    return Task.delegatedView(await this.tasks.delegate(actor, DelegateTaskInput.from(raw)));
  }
}

// MCP 도구 wait_subtasks (팀원 기다리기, 2026-11-19): 먼저 깨어난 위 작업(기한 · 실패 · 관리자 재촉)이
// 끝나지 않은 하위 작업을 더 기다린다. 골라서 취소할 수 있다. 위임처럼 라운드 하나를 쓰고, 에이전트는 여기서 멈춘다
@Injectable()
export class WaitSubtasksTool extends BaseTool {
  readonly name = 'wait_subtasks';
  readonly scope = Actor.AGENT;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: {
      minutes: { type: 'integer', minimum: 1, maximum: SubtaskWait.MINUTES_MAX },
      cancel: { type: 'array', maxItems: 10, items: { type: 'string', format: 'uuid' } },
    },
  };

  constructor(private readonly tasks: TaskService) {
    super();
  }

  async handle(actor: Actor, raw: unknown): Promise<DelegatedView> {
    return Task.delegatedView(await this.tasks.waitMore(actor, WaitSubtasksInput.from(raw)));
  }
}

// MCP 도구 set_plan (2026-11-20 큰 일은 계획 먼저, 2026-12-08 설계 먼저): 왜 · 단계마다 누가 · 무엇을 · 왜 · 목표와
// 완료 조건 · 하지 말 것을 한 번 정한다. 맡기기(delegate_task)는 이 설계의 단계 번호로만 한다. 완료 조건은 바꿀 수 없다
// (진전 없음이 이어지면 단계 · 하지 말 것만 다시, 2026-11-28 진행 장부). 처음 정할 때 완료 조건이 없으면 TaskPlan이 거절한다
@Injectable()
export class SetPlanTool extends BaseTool {
  readonly name = 'set_plan';
  readonly scope = Actor.AGENT;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: {
      why: { type: 'string', maxLength: TaskPlan.LINE_MAX },
      steps: {
        type: 'array',
        maxItems: TaskPlan.STEPS_MAX,
        items: {
          type: 'object',
          properties: {
            role: { type: 'string', maxLength: 40 },
            what: { type: 'string', maxLength: TaskPlan.LINE_MAX },
            why: { type: 'string', maxLength: TaskPlan.LINE_MAX },
            goal: SetPlanTool.list(TaskPlan.GOAL_MAX),
          },
          required: ['what', 'why', 'goal'],
        },
      },
      criteria: SetPlanTool.list(TaskPlan.CRITERIA_MAX),
      must_not: SetPlanTool.list(TaskPlan.MUST_NOT_MAX),
      facts: SetPlanTool.list(TaskPlan.FACTS_MAX),
      guesses: SetPlanTool.list(TaskPlan.GUESSES_MAX),
    },
    required: ['why', 'steps'],
  };

  private static list(max: number) {
    return {
      type: 'array',
      maxItems: max,
      items: { type: 'string', maxLength: TaskPlan.LINE_MAX },
    };
  }

  constructor(private readonly plans: TaskPlanService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<PlanSetView> {
    return this.plans.setPlan(actor, SetPlanInput.from(raw));
  }
}
