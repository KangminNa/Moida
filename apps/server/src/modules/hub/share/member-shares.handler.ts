import { Injectable } from '@nestjs/common';
import { BaseHandler, type DomainEvent } from '../../platform';
import { HubShareService } from './hub-share.service';

// 팀원을 내보냈다 (O5b, docs/팀.md 7장): 그 사람이 받은 허락을 모두 거둔다. 두 번 불려도 하나
@Injectable()
export class MemberSharesHandler extends BaseHandler {
  static readonly TOPIC = 'account.member.removed';

  constructor(private readonly shares: HubShareService) {
    super();
  }

  async handle(event: DomainEvent): Promise<void> {
    const userId = event.text('userId');
    if (userId !== null) await this.shares.revokeOf(event.spaceId, userId);
  }
}
