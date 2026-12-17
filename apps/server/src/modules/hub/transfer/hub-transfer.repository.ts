import { TableRepository } from '../../platform';
import { transfers } from '../hub.schema';
import type { TransferRow } from '../hub.tables';
import { Script } from '../script/script';
import { HubTransfer } from './hub-transfer';

// hub.transfers ↔ HubTransfer. 올리기 전에 "이 허브 앱의 도는 스크립트인가"를 묻는 길이 하나 더 있다
export class HubTransferRepository extends TableRepository<TransferRow, HubTransfer> {
  protected readonly table = transfers;
  protected readonly noun = '옮긴 파일';

  protected toEntity(row: TransferRow): HubTransfer {
    return HubTransfer.restore(row);
  }

  /** 같은 허브 · 같은 요청 id의 내려보내기 (hub_file_offer를 다시 불렀을 때) */
  async sent(hubId: string, requestId: string): Promise<HubTransfer | null> {
    return this.findOne({ hub_id: hubId, request_id: requestId });
  }

  /**
   * 이 기기(허브 앱)의 허브에서 끝나지 않은 스크립트의 허브 id. 아니면 null.
   * 잠그면(lock) 그사이 스크립트가 끝나 늦게 올린 파일이 끝난 스크립트에 붙지 않는다
   */
  async openScriptHub(
    spaceId: string,
    deviceId: string,
    scriptId: string,
    lock = false,
  ): Promise<string | null> {
    const [row] = await this.sql<{ hub_id: string }[]>`
      SELECT s.hub_id FROM hub.scripts s JOIN hub.hubs h ON h.id = s.hub_id
       WHERE s.id = ${scriptId} AND s.space_id = ${spaceId} AND h.device_id = ${deviceId}
         AND s.status = ANY(${[...Script.OPEN]}::text[])
       ${lock ? this.sql`FOR UPDATE OF s` : this.sql``}`;
    return row?.hub_id ?? null;
  }
}
