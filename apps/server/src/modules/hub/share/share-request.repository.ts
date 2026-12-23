import { ChangeSignal, TableRepository } from '../../platform';
import { Hub } from '../computer/hub';
import { shareRequests } from '../hub.schema';
import type { ShareRequestRow } from '../hub.tables';
import { ShareRequest } from './share-request';

// hub.share_requests ↔ ShareRequest
export class ShareRequestRepository extends TableRepository<ShareRequestRow, ShareRequest> {
  protected readonly table = shareRequests;
  protected readonly noun = '요청';

  protected toEntity(row: ShareRequestRow): ShareRequest {
    return ShareRequest.restore(row);
  }

  /** 한 컴퓨터에 한 사람이 낸 끝나지 않은 요청 (알리기만 한 것도, 잠근다) */
  async openOf(hubId: string, personId: string | null): Promise<ShareRequest[]> {
    const rows = await this.sql<ShareRequestRow[]>`
      SELECT * FROM hub.share_requests WHERE hub_id = ${hubId}
        AND person_id IS NOT DISTINCT FROM ${personId}::uuid AND status IN ('draft', 'asked')
      ORDER BY id FOR UPDATE`;
    return rows.map((r) => ShareRequest.restore(r));
  }

  /** 한 사람이 낸 끝나지 않은 요청 모두 (내보낼 때, 잠근다) */
  async openBy(spaceId: string, personId: string): Promise<ShareRequest[]> {
    const rows = await this.sql<ShareRequestRow[]>`
      SELECT * FROM hub.share_requests WHERE space_id = ${spaceId} AND person_id = ${personId}
        AND status IN ('draft', 'asked') ORDER BY id FOR UPDATE`;
    return rows.map((r) => ShareRequest.restore(r));
  }

  protected override async saveParts(request: ShareRequest): Promise<void> {
    await ChangeSignal.send(this.sql, [
      new ChangeSignal(request.spaceId, Hub.SIGNAL, request.hubId),
    ]);
  }
}
