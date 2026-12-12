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

  protected override async saveParts(find: WebFind): Promise<void> {
    await ChangeSignal.send(this.sql, [new ChangeSignal(find.spaceId, WebFind.CHANGED, find.id)]);
  }
}
