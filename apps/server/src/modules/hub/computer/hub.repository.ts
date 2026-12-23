import { ChangeSignal, TableRepository } from '../../platform';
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

  /** 그 사람의 멈추지 않은 허브 모두 (잠근다, 모두 멈추기) */
  async lockRunning(spaceId: string, ownerId: string | null): Promise<Hub[]> {
    const mine = { space_id: spaceId, owner_id: ownerId, paused: false };
    return this.find(mine, { order: ['id'], lock: true });
  }

  /** 연결 · 멈춤 · 이름 · 빠른 모델이 바뀌었다: 웹에 알린다 */
  protected override async saveParts(hub: Hub): Promise<void> {
    await ChangeSignal.send(this.sql, [new ChangeSignal(hub.spaceId, Hub.SIGNAL, hub.id)]);
  }
}
