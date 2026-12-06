import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { HandoffDownloadInput } from './handoff.input';
import type { HandoffTicketView } from './handoff.view';
import { HandoffFileQuery } from './handoff-file.query';

/** 넘겨받은 버전의 파일 하나를 받을 표 (코드 칸의 러너, K3b-1). 본문은 표로 GET download_path에서 받는다 */
@Injectable()
export class RoomDownloadBeginTool extends BaseTool {
  readonly name = 'room_download_begin';
  readonly scope = Actor.AGENT;
  readonly readOnly = true;
  readonly inputSchema = {
    properties: {
      version_id: { type: 'string', format: 'uuid' },
      part: { type: 'string', maxLength: 10 },
    },
    required: ['version_id', 'part'],
  };

  constructor(private readonly query: HandoffFileQuery) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<HandoffTicketView> {
    return this.query.begin(actor, HandoffDownloadInput.from(raw));
  }
}
