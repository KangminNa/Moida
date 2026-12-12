import { ChangeSignal, TableRepository } from '../../platform';
import { webFinds } from '../task.schema';
import type { WebFindRow } from '../task.tables';
import { WebFind } from './web-find';

// task.web_finds ↔ WebFind. 불러오기 · 잠그기 · 저장(바뀐 칸만, version으로 늦은 쓰기를 막는다)은 기반이 한다.
// 저장할 때마다 변경 신호(SSE)를 낸다: 에이전트가 결과를 나눠 보내면 결과 화면이 그때마다 다시 읽는다 (이벤트는 아니다)
export class WebFindRepository extends TableRepository<WebFindRow, WebFind> {
  protected readonly table = webFinds;
  protected readonly noun = 'web-find';

  protected toEntity(row: WebFindRow): WebFind {
    return WebFind.restore(row);
  }

  /**
   * 그 찾기가 속한 흐름 전체를 처음부터 끝까지 잠가서 (이어 묻기는 하나씩이라 한 줄로 이어진다).
   * 위로 첫 찾기를 찾고 거기서 아래로 내려간다. 없으면 빈 목록
   */
  async lockThread(spaceId: string, id: string): Promise<WebFind[]> {
    const rows = await this.sql<WebFindRow[]>`
      WITH RECURSIVE up AS (
        SELECT id, follows_id FROM task.web_finds WHERE space_id = ${spaceId} AND id = ${id}
        UNION ALL
        SELECT p.id, p.follows_id FROM task.web_finds p JOIN up ON p.id = up.follows_id
      ), down AS (
        SELECT f.id, 1 AS n FROM task.web_finds f
          WHERE f.id = (SELECT id FROM up WHERE follows_id IS NULL)
        UNION ALL
        SELECT c.id, down.n + 1 FROM task.web_finds c JOIN down ON c.follows_id = down.id
      )
      SELECT f.* FROM task.web_finds f JOIN down ON down.id = f.id
      WHERE f.space_id = ${spaceId}
      ORDER BY down.n FOR UPDATE OF f`;
    return rows.map((row) => this.toEntity(row));
  }

  protected override async saveParts(find: WebFind): Promise<void> {
    await ChangeSignal.send(this.sql, [new ChangeSignal(find.spaceId, WebFind.CHANGED, find.id)]);
  }
}
