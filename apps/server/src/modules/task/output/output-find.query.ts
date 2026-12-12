import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, type FindHit, type FindInput, FindQuery } from '../../platform';

// 찾기의 결과물 몫 (2026-12-12): 휴지통에 없는 결과물의 이름 (화면 찍기는 빼고). platform FindQuery에 종류 output으로 등록한다
@Injectable()
export class OutputFindQuery extends BaseQuery {
  static readonly KIND = 'output';

  async found(actor: Actor, input: FindInput): Promise<FindHit[]> {
    const spaceId = FindQuery.spaceOf(actor);
    const rows = await this.sql<
      { id: string; task_id: string | null; name: string; created_at: Date }[]
    >`
      SELECT id, task_id, name, created_at FROM task.outputs
       WHERE space_id = ${spaceId} AND deleted_at IS NULL AND NOT shot
         AND ${this.foundIn('name', input)}
       ORDER BY created_at DESC, id DESC LIMIT ${input.perKind}`;
    return rows.map((r) => ({
      kind: OutputFindQuery.KIND,
      id: r.id,
      title: r.name,
      snippet: null,
      at: r.created_at,
      href: r.task_id ? `/admin/library/outputs?task=${r.task_id}` : '/admin/library/outputs',
      place: null,
    }));
  }
}
