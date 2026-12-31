import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { PLAN_USAGE_STATUS, RUN_USAGE_METHOD } from '../task.tables';
import { PlanUsage } from '../usage/plan-usage';
import { JobService } from './job.service';
import type { NextJobsView } from './job.view';
import type { JobStateView, ProgressView } from './job-state.view';
import { JobSubmitService } from './job-submit.service';
import { SubmitResultInput } from './submit-result.input';
import { NextJobsInput, ReleaseJobInput, ReportProgressInput } from './task.input';

// 러너가 쓰는 MCP 도구 (run 권한). 러너는 일을 빌리고, AI CLI에게는 작업 토큰만 준다.
// 입력 모양을 바꾸면 러너와 스킬을 함께 고친다. 깨지는 변경은 새 도구 이름으로 (API설계 2장).

@Injectable()
export class NextJobsTool extends BaseTool {
  readonly name = 'next_jobs';
  override readonly team = true;
  readonly scope = Actor.RUN;
  readonly readOnly = false;
  override readonly polled = true;
  readonly inputSchema = {
    properties: {
      wait_seconds: {
        type: 'integer',
        minimum: 0,
        maximum: NextJobsInput.WAIT_MAX,
      },
      limit: {
        type: 'integer',
        minimum: 1,
        maximum: NextJobsInput.LIMIT_MAX,
      },
      tools: {
        type: 'array',
        items: { type: 'string' },
        maxItems: NextJobsInput.TOOLS_MAX,
      },
      signin_tools: {
        type: 'array',
        items: { type: 'string' },
        maxItems: NextJobsInput.TOOLS_MAX,
      },
      own_logins: {
        type: 'array',
        items: { type: 'string' },
        maxItems: NextJobsInput.TOOLS_MAX,
      },
      runner_build: {
        type: 'string',
        maxLength: NextJobsInput.BUILD_MAX,
      },
      cli_versions: {
        type: 'object',
        additionalProperties: { type: 'string', maxLength: NextJobsInput.BUILD_MAX },
      },
      browser: {
        type: 'boolean',
      },
      connector_check: {
        type: 'boolean',
      },
      local_mcp: {
        type: 'boolean',
      },
      hears: {
        type: 'array',
        items: { type: 'string' },
        maxItems: NextJobsInput.TOOLS_MAX,
      },
      forks: {
        type: 'array',
        items: { type: 'string' },
        maxItems: NextJobsInput.TOOLS_MAX,
      },
    },
  };

  constructor(private readonly tasks: JobService) {
    super();
  }

  async handle(actor: Actor, raw: unknown): Promise<NextJobsView> {
    return this.tasks.next(actor, NextJobsInput.from(raw));
  }
}

@Injectable()
export class ReportProgressTool extends BaseTool {
  readonly name = 'report_progress';
  override readonly team = true;
  readonly scope = Actor.RUN;
  readonly readOnly = false;
  override readonly idempotent = true;
  readonly inputSchema = {
    properties: {
      task_id: { type: 'string', format: 'uuid' },
      run_id: { type: 'string', format: 'uuid' },
      request_id: {
        type: 'string',
        maxLength: 200,
      },
      events: {
        type: 'array',
        maxItems: ReportProgressInput.EVENTS_MAX,
        items: {
          type: 'object',
          properties: {
            kind: {
              type: 'string',
              enum: ['read', 'write', 'result', 'error'],
            },
            body: { type: 'string', maxLength: 20_000 },
            tokens: { type: 'integer', minimum: 0 },
          },
          required: ['kind'],
        },
      },
      model: {
        type: 'string',
        maxLength: ReportProgressInput.MODEL_MAX,
      },
      cli_session: { type: 'string', maxLength: ReportProgressInput.CLI_SESSION_MAX },
      resumed: { type: 'boolean' },
      work_from: { type: 'string', maxLength: 64 },
      work_to: { type: 'string', maxLength: 64 },
      heard: {
        type: 'array',
        maxItems: ReportProgressInput.EVENTS_MAX,
        items: {
          type: 'object',
          properties: { n: { type: 'integer', minimum: 1 } },
          required: ['n'],
        },
      },
      photos: { type: 'boolean' },
      plan_usage: {
        type: 'array',
        maxItems: ReportProgressInput.PLAN_USAGE_MAX,
        items: {
          type: 'object',
          properties: {
            window: { type: 'string', maxLength: 40 },
            percent: {
              type: 'integer',
              minimum: 0,
              maximum: PlanUsage.PERCENT_MAX,
            },
            resets_at: { type: 'string', format: 'date-time' },
            status: {
              type: 'string',
              enum: PLAN_USAGE_STATUS,
            },
          },
          required: ['window', 'percent', 'resets_at'],
        },
      },
      run_usage: {
        type: 'object',
        properties: {
          method: { type: 'string', enum: RUN_USAGE_METHOD },
          model: { type: 'string', maxLength: 120 },
          input_tokens: { type: 'integer', minimum: 0 },
          output_tokens: { type: 'integer', minimum: 0 },
          cache_read_tokens: { type: 'integer', minimum: 0 },
          cache_write_tokens: { type: 'integer', minimum: 0 },
          cost_usd: { type: 'number', minimum: 0 },
        },
        required: ['method'],
      },
    },
    required: ['task_id', 'events'],
  };

  constructor(private readonly tasks: JobService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<ProgressView> {
    return this.tasks.report(actor, ReportProgressInput.from(raw));
  }
}

@Injectable()
export class SubmitResultTool extends BaseTool {
  readonly name = 'submit_result';
  override readonly team = true;
  readonly scope = Actor.RUN;
  readonly readOnly = false;
  override readonly idempotent = true;
  readonly inputSchema = {
    properties: {
      task_id: { type: 'string', format: 'uuid' },
      run_id: { type: 'string', format: 'uuid' },
      request_id: {
        type: 'string',
        maxLength: 200,
      },
      status: { type: 'string', enum: ['done', 'failed'] },
      result: { type: 'object' },
      error: { type: 'string', maxLength: 4000 },
      work_to: { type: 'string', maxLength: 64 },
    },
    required: ['task_id', 'request_id', 'status'],
  };

  constructor(private readonly tasks: JobSubmitService) {
    super();
  }

  async handle(actor: Actor, raw: unknown): Promise<JobStateView> {
    return (await this.tasks.submit(actor, SubmitResultInput.from(raw))).stateView();
  }
}

@Injectable()
export class ReleaseJobTool extends BaseTool {
  readonly name = 'release_job';
  override readonly team = true;
  readonly scope = Actor.RUN;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: {
      task_id: { type: 'string', format: 'uuid' },
      run_id: { type: 'string', format: 'uuid' },
      reason: { type: 'string', maxLength: 1000 },
    },
    required: ['task_id', 'reason'],
  };

  constructor(private readonly tasks: JobService) {
    super();
  }

  async handle(actor: Actor, raw: unknown): Promise<JobStateView> {
    return (await this.tasks.release(actor, ReleaseJobInput.from(raw))).stateView();
  }
}
