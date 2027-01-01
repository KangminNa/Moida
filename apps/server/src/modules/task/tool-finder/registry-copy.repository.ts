import { TableRepository } from '../../platform';
import { toolCatalogSyncs } from '../task.schema';
import type { ToolCatalogSyncRow } from '../task.tables';
import type { RegistryServer } from './registry-server.policy';
import { RegistrySync } from './registry-sync';

// task.tool_catalog_syncs ↔ RegistrySync, 그리고 받은 쪽을 사본(task.tool_catalog)에 옮기기
export class RegistryCopyRepository extends TableRepository<ToolCatalogSyncRow, RegistrySync> {
  protected readonly table = toolCatalogSyncs;
  protected readonly noun = '목록 받기';

  protected toEntity(row: ToolCatalogSyncRow): RegistrySync {
    return RegistrySync.restore(row);
  }

  lockSync(): Promise<RegistrySync | null> {
    return this.findOne({ id: RegistrySync.ID }, { lock: true });
  }

  /** 한 쪽을 옮긴다: 바로 붙일 수 있는 것은 넣거나 덮고, 내렸거나 원격 주소가 없어진 것은 지운다 */
  async apply(servers: readonly RegistryServer[], seenAt: Date): Promise<void> {
    const byName = new Map(servers.map((s) => [s.name, s]));
    const all = [...byName.values()];
    const kept = all.filter((s) => s.active && s.url !== null);
    const gone = all.filter((s) => !s.active || s.url === null).map((s) => s.name);
    if (gone.length > 0) await this.sql`DELETE FROM task.tool_catalog WHERE name = ANY(${gone})`;
    if (kept.length === 0) return;
    const rows = kept.map((s) => ({
      name: s.name,
      title: s.title,
      description: s.description,
      url: s.url,
      transport: s.transport,
      headers: [...s.headers],
      publisher: s.publisher,
      domain: s.domain,
      seen_at: seenAt,
    }));
    await this.sql`
      INSERT INTO task.tool_catalog ${this.sql(rows as never)}
      ON CONFLICT (name) DO UPDATE SET
        title = EXCLUDED.title, description = EXCLUDED.description, url = EXCLUDED.url,
        transport = EXCLUDED.transport, headers = EXCLUDED.headers, publisher = EXCLUDED.publisher,
        domain = EXCLUDED.domain, seen_at = EXCLUDED.seen_at`;
  }

  /** 전부 받은 차례에 보이지 않은 것을 지운다 */
  async sweep(startedAt: Date): Promise<void> {
    await this.sql`DELETE FROM task.tool_catalog WHERE seen_at < ${startedAt}`;
  }
}
