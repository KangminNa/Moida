import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery } from '../../platform';
import { DraftOutputQuery } from '../output/draft-output.query';

// 러너가 받을 수 있는 결과물인지 묻는 읽기 (TaskQuery.heldMaterial이 부른다): 같은 대화의 결과물(browse, 2026-11-30)과
// 코드 일의 일감이 고른 시안 · 그 그림(K3b-1, docs/작업장.md 18.5)
@Injectable()
export class MaterialReachQuery extends BaseQuery {
  /** 결과물이 이 일의 일감(payload.work_item_id)이 고른 시안이거나 그 시안의 그림(같은 작업의 `<이름>-데스크톱.png` · `-폰.png`)인가 */
  async workItemDesign(actor: Actor, taskId: string, outputId: string): Promise<boolean> {
    const spaceId = actor.requireSpace();
    const [hit] = await this.sql<{ ok: boolean }[]>`
      SELECT EXISTS (
        SELECT 1 FROM task.tasks t
        JOIN task.work_items w
          ON w.space_id = t.space_id AND w.id::text = t.payload ->> 'work_item_id'
        JOIN task.outputs d
          ON d.space_id = w.space_id AND d.id = w.design_output_id AND d.deleted_at IS NULL
        JOIN task.outputs o
          ON o.space_id = d.space_id AND o.id = ${outputId} AND o.deleted_at IS NULL
        WHERE t.space_id = ${spaceId} AND t.id = ${taskId}
          AND (o.id = d.id OR (o.shot AND o.task_id = d.task_id AND o.name IN (
            regexp_replace(d.name, '[.]html?$', '', 'i') || ${DraftOutputQuery.DESKTOP},
            regexp_replace(d.name, '[.]html?$', '', 'i') || ${DraftOutputQuery.PHONE})))
      ) AS ok`;
    return hit?.ok === true;
  }

  /** 결과물을 만든 작업이 이 작업과 같은 맨 위 작업 아래에 있는가 (휴지통의 결과물은 아님) */
  async sameTree(actor: Actor, taskId: string, outputId: string): Promise<boolean> {
    const spaceId = actor.requireSpace();
    const [hit] = await this.sql<{ ok: boolean }[]>`
      WITH RECURSIVE up AS (
        SELECT id, parent_id, 0 AS step, 'mine' AS side FROM task.tasks
        WHERE space_id = ${spaceId} AND id = ${taskId}
        UNION ALL
        SELECT id, parent_id, 0, 'made' FROM task.tasks
        WHERE space_id = ${spaceId} AND id = (
          SELECT task_id FROM task.outputs
          WHERE space_id = ${spaceId} AND id = ${outputId} AND deleted_at IS NULL)
        UNION ALL
        SELECT t.id, t.parent_id, up.step + 1, up.side FROM task.tasks t
        JOIN up ON t.id = up.parent_id AND t.space_id = ${spaceId}
        WHERE up.step < 10
      )
      SELECT count(DISTINCT side) = 2 AS ok FROM up WHERE parent_id IS NULL
      GROUP BY id ORDER BY ok DESC LIMIT 1`;
    return hit?.ok === true;
  }
}
