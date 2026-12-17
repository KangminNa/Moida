import { TableRepository } from '../../platform';
import { hubs } from '../hub.schema';
import type { HubRow } from '../hub.tables';
import { Hub } from './hub';

// hub.hubs ↔ Hub. 허브 앱의 기기로 찾는 길이 하나 더 있다 (hello)
export class HubRepository extends TableRepository<HubRow, Hub> {
  protected readonly table = hubs;
  protected readonly noun = '허브';

  protected toEntity(row: HubRow): Hub {
    return Hub.restore(row);
  }

  /** 이 기기의 허브 (잠근다). 처음 연결이면 null */
  async lockByDevice(spaceId: string, deviceId: string): Promise<Hub | null> {
    const [row] = await this.sql<HubRow[]>`
      SELECT * FROM hub.hubs WHERE space_id = ${spaceId} AND device_id = ${deviceId} FOR UPDATE`;
    return row ? Hub.restore(row) : null;
  }
}
