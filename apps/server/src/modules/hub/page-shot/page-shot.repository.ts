import { ChangeSignal, TableRepository } from '../../platform';
import { pageShots } from '../hub.schema';
import type { PageShotRow } from '../hub.tables';
import { PageShot } from './page-shot';

/** 사진을 찍은 스크립트 */
export interface ShotScript {
  readonly hub_id: string;
  readonly task_id: string;
}

// hub.page_shots ↔ PageShot
export class PageShotRepository extends TableRepository<PageShotRow, PageShot> {
  protected readonly table = pageShots;
  protected readonly noun = '화면 사진';

  protected toEntity(row: PageShotRow): PageShot {
    return PageShot.restore(row);
  }

  /**
   * 이 기기(앱)의 컴퓨터가 최근에 돌린 스크립트. 아니면 null.
   * 끝난 것도 된다: 사람이 앱에서 "다시 찍기"를 누르는 때는 그 스크립트가 끝난 뒤다
   */
  async scriptOf(spaceId: string, deviceId: string, scriptId: string): Promise<ShotScript | null> {
    const [row] = await this.sql<ShotScript[]>`
      SELECT s.hub_id, s.task_id FROM hub.scripts s JOIN hub.hubs h ON h.id = s.hub_id
       WHERE s.id = ${scriptId} AND s.space_id = ${spaceId} AND h.device_id = ${deviceId}
         AND s.task_id IS NOT NULL AND s.created_at > now() - make_interval(days => ${PageShot.DAYS})`;
    return row ?? null;
  }

  protected override async saveParts(shot: PageShot): Promise<void> {
    await ChangeSignal.send(this.sql, [
      new ChangeSignal(shot.spaceId, PageShot.SIGNAL, shot.hubId),
    ]);
  }
}
