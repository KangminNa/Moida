import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { HubShareService } from './hub-share.service';
import { ShareAskInput } from './share-request.input';
import type { ShareRequestView } from './share-request.view';

// hub_share_ask (O5b 2026-12-23): Moda는 남의 컴퓨터에 허락이 필요하다고 알리기만 한다. 대화에 카드가 뜨고 보내는 것은 사람이다
// (원칙 7: 권한은 사람). 설명은 hub.tools.ko.json
@Injectable()
export class HubShareAskTool extends BaseTool {
  readonly name = 'hub_share_ask';
  override readonly team = true;
  readonly scope = Actor.AGENT;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: {
      hub_id: { type: 'string', format: 'uuid' },
      hand: { type: 'string', enum: ['files', 'shell', 'desktop'] },
      target: { type: 'string', maxLength: 500 },
      mode: { type: 'string', enum: ['read', 'write'] },
      term: { type: 'string', enum: ['hour', 'today', 'open'] },
      reason: { type: 'string', maxLength: 300 },
    },
    required: ['hub_id', 'hand', 'mode', 'reason'],
  };

  constructor(private readonly service: HubShareService) {
    super();
  }

  handle(actor: Actor, input: unknown): Promise<ShareRequestView> {
    return this.service.draft(actor, ShareAskInput.fromTool(input));
  }
}
