import { TableRepository } from '../../platform';
import { serviceKeys } from '../task.schema';
import type { ServiceKeyRow } from '../task.tables';
import { ServiceKey } from './service-key';

// task.service_keys ↔ ServiceKey (바깥 연결, 2026-12-07)
export class ServiceKeyRepository extends TableRepository<ServiceKeyRow, ServiceKey> {
  protected readonly table = serviceKeys;
  protected readonly noun = '바깥 연결 키';

  protected toEntity(row: ServiceKeyRow): ServiceKey {
    return ServiceKey.restore(row);
  }

  /** 같은 공간의 같은 requestId (다시 보낸 만들기) */
  sent(spaceId: string, requestId: string): Promise<ServiceKey | null> {
    return this.findOne({ space_id: spaceId, request_id: requestId });
  }

  /** 프로젝트의 살아 있는 키 수. 프로젝트마다 잠근다 (동시에 만들어도 한도를 넘지 않게) */
  async liveOf(projectId: string): Promise<number> {
    await this
      .sql`SELECT pg_advisory_xact_lock(hashtextextended(${`task.service_keys:${projectId}`}, 0))`;
    const [row] = await this.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM task.service_keys
      WHERE project_id = ${projectId} AND revoked_at IS NULL`;
    return Number(row?.n ?? 0);
  }
}
