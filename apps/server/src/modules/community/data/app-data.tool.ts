import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { DataListInput, ToolRowsInput } from './app-data.input';
import { AppDataQuery } from './app-data.query';
import type { AppRowsView } from './app-data.view';

// 에이전트가 앱 표의 줄을 읽는다 (2026-12-01): 공개하는 표(publish)의 임시 줄을 골라 공개 승인(app.row.publish, 대상 줄 id)을 올린다.
// 줄을 넣는 길은 그대로 설정 제안(app_data)이다. 설명 · 칸 설명은 community.tools.ko.json에
@Injectable()
export class AppRowsTool extends BaseTool {
  readonly name = 'app_rows';
  readonly scope = Actor.WRITE;
  readonly readOnly = true;
  readonly inputSchema = {
    properties: {
      app_id: { type: 'string', format: 'uuid' },
      table: { type: 'string', maxLength: 40 },
      drafts_only: { type: 'boolean' },
      limit: { type: 'integer', minimum: 1, maximum: DataListInput.LIMIT_MAX },
    },
    required: ['app_id', 'table'],
  };

  constructor(private readonly query: AppDataQuery) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<AppRowsView> {
    return this.query.forTool(actor, ToolRowsInput.from(raw));
  }
}
