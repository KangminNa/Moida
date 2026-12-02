import { TableRepository } from '../../platform';
import { sources } from '../task.schema';
import type { SourceRow } from '../task.tables';
import { Source } from './source';

/** 출처 검사가 보는 일의 사실: 종류 · 지시서의 기간 · 검토 · 검증 일인가 · 맡은 에이전트의 역할 */
export type ClaimTaskRow = {
  kind: string;
  fresh_days: number | null;
  judging: boolean;
  preset: string | null;
};

// task.sources ↔ Source (추가만, Moida 2 찾기)
export class SourceRepository extends TableRepository<SourceRow, Source> {
  protected readonly table = sources;
  protected readonly noun = '출처';

  protected toEntity(row: SourceRow): Source {
    return Source.restore(row);
  }

  /** 이 일과 그 아래 일들이 읽은 페이지 (주소 · 준 주소 · 등급) */
  pagesIn(taskId: string): Promise<Pick<SourceRow, 'url' | 'asked' | 'tier'>[]> {
    return this.sql<Pick<SourceRow, 'url' | 'asked' | 'tier'>[]>`
      WITH RECURSIVE tree AS (
        SELECT id FROM task.tasks WHERE id = ${taskId}
        UNION ALL
        SELECT t.id FROM task.tasks t JOIN tree ON t.parent_id = tree.id
      )
      SELECT url, asked, tier FROM task.sources
      WHERE task_id IN (SELECT id FROM tree) AND kind = 'page'`;
  }

  /** 같은 일에 같은 길로 같은 페이지를 이미 남겼는가 (결과를 다시 물어도 한 줄) */
  async seen(taskId: string, via: string, url: string): Promise<boolean> {
    return this.exists(sources, { task_id: taskId, via, url });
  }

  /** 출처 검사가 보는 일의 사실 (없으면 null) */
  async claimTask(taskId: string): Promise<ClaimTaskRow | null> {
    const [row] = await this.sql<ClaimTaskRow[]>`
      SELECT t.kind,
        CASE WHEN t.payload->'brief'->>'freshDays' ~ '^[0-9]{1,4}$'
          THEN (t.payload->'brief'->>'freshDays')::int END AS fresh_days,
        (t.payload ? 'verifyOf' OR coalesce(t.payload->'chat'->>'review', '') = 'true') AS judging,
        a.preset
      FROM task.tasks t LEFT JOIN task.agents a ON a.id = t.agent_id
      WHERE t.id = ${taskId}`;
    return row ?? null;
  }
}
