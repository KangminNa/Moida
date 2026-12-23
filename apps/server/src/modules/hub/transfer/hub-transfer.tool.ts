import { Injectable } from '@nestjs/common';
import type { DriveFileView } from '../../drive';
import { Actor, BaseTool } from '../../platform';
import { HubFileKeepInput, HubFileOfferInput, TransferIdInput } from './hub-transfer.input';
import { HubTransferQuery } from './hub-transfer.query';
import { HubTransferService } from './hub-transfer.service';
import type { HubFileView, HubTransferView } from './hub-transfer.view';

// 허브와 파일 주고받기 MCP 도구 (H3b 2026-12-17, docs/허브.md 8i장). Moda(작업 토큰)만. 설명 · 칸 설명은 hub.tools.ko.json.
// 옮기는 일 자체는 스크립트의 단계(files.send · files.receive)가 하고, 이 도구들은 서버 쪽 끝을 다룬다

const UUID = { type: 'string', format: 'uuid' } as const;

/** hub_file { transfer_id }: 허브가 올린 파일의 내용 (글 · 그림 · 정보만) */
@Injectable()
export class HubFileTool extends BaseTool {
  readonly name = 'hub_file';
  override readonly team = true;
  readonly scope = Actor.AGENT;
  readonly readOnly = true;
  readonly inputSchema = { properties: { transfer_id: UUID }, required: ['transfer_id'] };

  constructor(private readonly query: HubTransferQuery) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<HubFileView> {
    return this.query.read(actor, TransferIdInput.fromTool(raw));
  }
}

/** hub_file_keep: 허브가 올린 파일을 파일 메뉴에 Moda의 파일로 남긴다 */
@Injectable()
export class HubFileKeepTool extends BaseTool {
  readonly name = 'hub_file_keep';
  readonly scope = Actor.AGENT;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: {
      request_id: BaseTool.REQUEST_ID,
      transfer_id: UUID,
      name: { type: 'string', minLength: 1, maxLength: 255 },
      folder_id: UUID,
      project_id: UUID,
    },
    required: ['request_id', 'transfer_id'],
  };

  constructor(private readonly service: HubTransferService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<DriveFileView> {
    return this.service.keep(actor, HubFileKeepInput.fromTool(raw));
  }
}

/** hub_file_offer: 파일 메뉴의 파일을 허브로 내려보낼 준비 (다음 hub_run의 files.receive가 받는다) */
@Injectable()
export class HubFileOfferTool extends BaseTool {
  readonly name = 'hub_file_offer';
  readonly scope = Actor.AGENT;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: {
      request_id: BaseTool.REQUEST_ID,
      hub_id: UUID,
      drive_file_id: UUID,
      revision: { type: 'integer', minimum: 1 },
    },
    required: ['request_id', 'hub_id', 'drive_file_id'],
  };

  constructor(private readonly service: HubTransferService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<HubTransferView> {
    return this.service.offer(actor, HubFileOfferInput.fromTool(raw));
  }
}
