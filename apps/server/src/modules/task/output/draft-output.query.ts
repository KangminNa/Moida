import { Injectable } from '@nestjs/common';
import { Actor, BaseQuery, Forbidden, NotFound, RuleViolation } from '../../platform';

/** 시안 하나 (결과물 HTML)와 러너가 찍은 그 시안의 폰 · 데스크톱 그림 */
export interface DraftOutputRow {
  id: string;
  name: string;
  task_id: string | null;
  desktop: string | null;
  phone: string | null;
}

// 디자인 시안의 결과물 읽기 (docs/운영.md 13.4, P4). 시안은 동작하는 HTML(이름이 .html) 결과물이고, 러너가 결과 화면 찍기에서
// 시안마다 `<이름>-데스크톱.png` · `<이름>-폰.png`(shot)를 같은 작업에 올린다 (apps/runner ResultShots.cardName).
// 같은 작업에서 다시 찍었으면 마지막 것. 휴지통 결과물은 없는 것과 같다
@Injectable()
export class DraftOutputQuery extends BaseQuery {
  private static readonly HTML = /\.html?$/i;
  static readonly DESKTOP = '-데스크톱.png';
  static readonly PHONE = '-폰.png';

  /** 고른 시안들 (보낸 순서대로). 없거나 HTML이 아니면 422: 에이전트가 고칠 수 있게 이름을 적는다 */
  async drafts(
    actor: Actor,
    spaceId: string,
    ids: readonly string[],
  ): Promise<readonly DraftOutputRow[]> {
    if (actor.requireSpace() !== spaceId) throw new Forbidden(Actor.AGENT);
    const rows = await this.sql<DraftOutputRow[]>`
      SELECT o.id, o.name, o.task_id,
             (SELECT s.id FROM task.outputs s
               WHERE s.task_id = o.task_id AND s.shot AND s.deleted_at IS NULL
                 AND s.name = regexp_replace(o.name, '[.]html?$', '', 'i') || ${DraftOutputQuery.DESKTOP}
               ORDER BY s.created_at DESC LIMIT 1) AS desktop,
             (SELECT s.id FROM task.outputs s
               WHERE s.task_id = o.task_id AND s.shot AND s.deleted_at IS NULL
                 AND s.name = regexp_replace(o.name, '[.]html?$', '', 'i') || ${DraftOutputQuery.PHONE}
               ORDER BY s.created_at DESC LIMIT 1) AS phone
        FROM task.outputs o
       WHERE o.space_id = ${spaceId} AND o.deleted_at IS NULL AND NOT o.shot
         AND o.id = ANY(${ids as string[]}::uuid[])`;
    const byId = new Map(rows.map((r) => [r.id, r]));
    return ids.map((id) => {
      const row = byId.get(id);
      if (!row) throw new NotFound(`없거나 휴지통에 있는 결과물이에요: ${id}`);
      if (!DraftOutputQuery.HTML.test(row.name))
        throw new RuleViolation(`시안은 동작하는 HTML 결과물이에요: ${row.name}`);
      return row;
    });
  }
}
