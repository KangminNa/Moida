import { Injectable } from '@nestjs/common';
import { BaseHandler, type DomainEvent } from '../../platform';
import { DeviceService } from './device.service';

// 팀원을 내보냈다 (O5a, docs/팀.md): 그 사람이 연결한 기기를 모두 끊는다. 두 번 불려도 하나.
// 토큰은 이미 그때부터 통하지 않는다 (DeviceQuery.actorFor가 끝난 팀원의 기기를 알아보지 않는다)
@Injectable()
export class MemberDevicesHandler extends BaseHandler {
  static readonly TOPIC = 'account.member.removed';

  constructor(private readonly devices: DeviceService) {
    super();
  }

  async handle(event: DomainEvent): Promise<void> {
    const userId = event.text('userId');
    if (userId !== null) await this.devices.revokeOf(event.spaceId, userId);
  }
}
