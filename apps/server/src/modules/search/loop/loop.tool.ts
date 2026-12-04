import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { RunIdInput } from './loop.input';
import { LoopQuery } from './loop.query';
import type { JudgeBatchView, TuneBatchView } from './loop.view';

// 발전 루프의 읽기 도구 (docs/검색.md 13c). 판정 일 · 제안 일의 작업 토큰은 자기 도구만 본다 (task-kinds.json의 tools),
// 읽기 허락(runId)이 그 루프 일 하나에만 닿게 한다. 설명 · 칸 설명은 search.tools.ko.json에

/** 판정 일의 표본 */
@Injectable()
export class SearchJudgeBatchTool extends BaseTool {
  readonly name = 'search_judge_batch';
  readonly scope = Actor.AGENT;
  readonly readOnly = true;
  readonly inputSchema = {
    properties: { run_id: { type: 'string', format: 'uuid' } },
    required: ['run_id'],
  };

  constructor(private readonly query: LoopQuery) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<JudgeBatchView> {
    return this.query.judgeBatch(actor, RunIdInput.from(raw));
  }
}

/** 제안 일의 재료 */
@Injectable()
export class SearchTuneBatchTool extends BaseTool {
  readonly name = 'search_tune_batch';
  readonly scope = Actor.AGENT;
  readonly readOnly = true;
  readonly inputSchema = {
    properties: { run_id: { type: 'string', format: 'uuid' } },
    required: ['run_id'],
  };

  constructor(private readonly query: LoopQuery) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<TuneBatchView> {
    return this.query.tuneBatch(actor, RunIdInput.from(raw));
  }
}
