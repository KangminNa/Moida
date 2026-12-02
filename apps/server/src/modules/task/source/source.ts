import { BaseEntity, type PluginSource, SourceTier, TableEntity } from '../../platform';
import type { SourceNew, SourceRow } from '../task.tables';

// 출처 장부의 한 줄 (task.sources, 추가만, Moida 2 찾기 F2): 에이전트가 일하며 쓴 검색어(query)나 읽은 페이지(page).
// 등급은 서버가 주소로 정한다 (SourceTier). 본문은 남기지 않는다
export class Source extends TableEntity<SourceRow, SourceNew> {
  static readonly READ_URL = 'read_url';
  private static readonly URL_MAX = 2000;
  private static readonly TITLE_MAX = 300;
  private static readonly QUERY_MAX = 200;

  /** via: read_url · plugin:<패키지> */
  static of(spaceId: string, taskId: string, via: string, source: PluginSource, now: Date): Source {
    const base = {
      id: BaseEntity.newId(),
      space_id: spaceId,
      task_id: taskId,
      via,
      created_at: now,
    };
    if (source.kind === 'query')
      return new Source(
        { ...base, kind: 'query', query: source.query.trim().slice(0, Source.QUERY_MAX) || '-' },
        true,
      );
    const url = source.url.slice(0, Source.URL_MAX);
    const asked = source.asked && source.asked !== source.url ? source.asked : null;
    return new Source(
      {
        ...base,
        kind: 'page',
        url,
        asked: asked?.slice(0, Source.URL_MAX) ?? null,
        title: source.title?.trim().slice(0, Source.TITLE_MAX) || null,
        tier: SourceTier.of(url),
      },
      true,
    );
  }

  static restore(row: SourceRow): Source {
    return new Source(row);
  }
}
