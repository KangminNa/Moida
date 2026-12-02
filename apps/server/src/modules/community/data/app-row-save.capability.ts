import { Injectable } from '@nestjs/common';
import { Actor, BaseCapability, type CapabilityEffect } from '../../platform';
import { SaveRowInput } from './app-data.input';
import { AppRowSaveService } from './app-row-save.service';

// 공개하는 앱 표에 임시 줄 쓰기 (Moida 2 S5a, 블로그 → 앱): MCP app_row_save { request_id, app_id, table, row_id?, values }.
// 효과 write라 바로 쓴다 (임시 줄은 보이지 않는다). 공개는 app_row_publish 승인으로만
@Injectable()
export class AppRowSaveCapability extends BaseCapability<SaveRowInput> {
  readonly name = 'app.row.save';
  readonly effects: readonly CapabilityEffect[] = ['write'];
  readonly scope = Actor.WRITE;
  readonly inputSchema = {
    properties: {
      request_id: { type: 'string', format: 'uuid' },
      app_id: { type: 'string', format: 'uuid' },
      table: { type: 'string', maxLength: 40 },
      row_id: { type: 'string', format: 'uuid' },
      values: { type: 'object' },
    },
    required: ['request_id', 'app_id', 'table', 'values'],
  };

  constructor(private readonly rows: AppRowSaveService) {
    super();
  }

  input(raw: unknown): SaveRowInput {
    return SaveRowInput.from(raw);
  }

  override async run(actor: Actor, input: SaveRowInput): Promise<object> {
    return (await this.rows.save(actor, input)).toJSON();
  }
}
