import { TableRepository } from '../../platform';
import { pushes } from '../hub.schema';
import type { PushRow } from '../hub.tables';
import { Push } from './push';

// hub.pushes ↔ Push
export class PushRepository extends TableRepository<PushRow, Push> {
  protected readonly table = pushes;
  protected readonly noun = '올리기';

  protected toEntity(row: PushRow): Push {
    return Push.restore(row);
  }

  lockRequest(spaceId: string, requestId: string): Promise<Push | null> {
    return this.findOne({ space_id: spaceId, request_id: requestId }, { lock: true });
  }

  /** 앱이 붙거나 깨울 때 보낼 것 */
  open(hubId: string): Promise<Push[]> {
    return this.find({ hub_id: hubId, state: 'open' }, { order: ['id'] });
  }
}
