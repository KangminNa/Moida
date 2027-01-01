import { Injectable } from '@nestjs/common';
import { BaseQuery } from '../../platform';
import type { ToolCatalogRow, ToolCatalogSyncRow } from '../task.tables';
import { RegistryServer } from './registry-server.policy';

// 공식 MCP 레지스트리의 사본 읽기 (docs/MCP.md 13장). 누구에게나 같은 바깥 자료라 Actor는 부르는 Query가 본다
@Injectable()
export class RegistryCopyQuery extends BaseQuery {
  private static readonly LIMIT = 200;

  /** 끝까지 받은 마지막 차례. 아직 한 번도 다 받지 않았으면 null */
  async syncedAt(): Promise<Date | null> {
    const [row] = await this.sql<Pick<ToolCatalogSyncRow, 'synced_at'>[]>`
      SELECT synced_at FROM task.tool_catalog_syncs`;
    return row?.synced_at ?? null;
  }

  /** 게시자가 이 도메인이거나 낱말이 모두 든 서버. 게시자 · 제목 · 이름 · 설명 차례 */
  async search(words: readonly string[], domains: readonly string[]): Promise<RegistryServer[]> {
    const like = words.map((w) => `%${w.replace(/[\\%_]/g, '\\$&')}%`);
    const under = domains.map((d) => `%.${d}`);
    const rows = await this.sql<ToolCatalogRow[]>`
      SELECT c.* FROM task.tool_catalog c,
        LATERAL (SELECT
          c.domain = ANY(${[...domains]}::text[]) OR c.domain LIKE ANY(${under}::text[]) AS theirs,
          cardinality(${like}::text[]) > 0 AND c.title ILIKE ALL(${like}::text[]) AS titled,
          cardinality(${like}::text[]) > 0 AND c.name ILIKE ALL(${like}::text[]) AS named,
          cardinality(${like}::text[]) > 0
            AND concat_ws(' ', c.title, c.name, c.description) ILIKE ALL(${like}::text[]) AS told
        ) m
      WHERE m.theirs OR m.told
      ORDER BY m.theirs DESC NULLS LAST, m.titled DESC, m.named DESC, c.name
      LIMIT ${RegistryCopyQuery.LIMIT}`;
    return rows.map(RegistryCopyQuery.serverOf);
  }

  async one(name: string): Promise<RegistryServer | null> {
    const [row] = await this.sql<ToolCatalogRow[]>`
      SELECT * FROM task.tool_catalog WHERE name = ${name}`;
    return row ? RegistryCopyQuery.serverOf(row) : null;
  }

  private static serverOf(this: void, r: ToolCatalogRow): RegistryServer {
    return new RegistryServer(
      r.name,
      r.title,
      r.description,
      r.url,
      r.transport,
      r.headers,
      r.publisher,
      r.domain,
    );
  }
}
