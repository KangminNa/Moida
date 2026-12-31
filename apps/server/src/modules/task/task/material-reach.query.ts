import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery } from '../../platform';

// 러너가 받을 수 있는 결과물인지 묻는 읽기 (TaskQuery.heldMaterial이 부른다): 같은 대화의 결과물(browse, 2026-11-30).
// 코드 일이 일감의 시안을 받던 길은 일감과 함께 지웠다 (2026-12-16 R5)
// 일하는 중에 붙인 사진도 받는다 (2026-12-31): 그 작업의 소식에 서버가 적은 참조다
@Injectable()
export class MaterialReachQuery extends BaseQuery {
  /** 이 회차가 도는 동안 붙인 사진인가 */
  async said(taskId: string, outputId: string): Promise<boolean> {
    const at = JSON.stringify([{ id: outputId }]);
    const [hit] = await this.sql<{ ok: boolean }[]>`
      SELECT EXISTS (SELECT 1 FROM task.chat_updates
        WHERE task_id = ${taskId} AND kind = 'appended' AND data->'refs' @> ${at}::text::jsonb) AS ok`;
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
