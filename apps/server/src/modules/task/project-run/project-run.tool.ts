import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { ProjectRun } from './project-run';
import { ProjectRunProposeInput } from './project-run.input';
import { ProjectRunService } from './project-run.service';
import type { RunOfferedView } from './project-run.view';
import { RunCriteria } from './run-criteria.policy';

// 끝까지 모드 제안 MCP 도구 (2026-12-11 R3). 글은 task.tools.ko.json에.

/** project_run_propose: 대표가 프로젝트의 대화에 "끝까지 시작" 카드를 내고 회차를 끝낸다. 시작은 관리자 */
@Injectable()
export class ProjectRunProposeTool extends BaseTool {
  readonly name = 'project_run_propose';
  readonly scope = Actor.AGENT;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: {
      goal: { type: 'string', maxLength: ProjectRun.GOAL_MAX },
      done: {
        type: 'array',
        minItems: 1,
        maxItems: RunCriteria.MAX,
        items: {
          type: 'object',
          properties: {
            kind: { type: 'string', enum: ['work_items', 'command', 'review'] },
            name: { type: 'string', maxLength: 40 },
            ids: { type: 'array', items: { type: 'string' }, maxItems: RunCriteria.IDS_MAX },
            items: {
              type: 'array',
              items: { type: 'string', maxLength: RunCriteria.LINE_MAX },
              maxItems: RunCriteria.ITEMS_MAX,
            },
          },
          required: ['kind'],
        },
      },
      budget: {
        type: 'object',
        properties: {
          hours: { type: 'integer', minimum: 1, maximum: ProjectRun.HOURS_MAX },
          turns: { type: 'integer', minimum: 1, maximum: ProjectRun.TURNS_MAX },
        },
      },
    },
    required: ['goal', 'done'],
  };

  constructor(private readonly runs: ProjectRunService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<RunOfferedView> {
    return this.runs.propose(actor, ProjectRunProposeInput.from(raw));
  }
}
