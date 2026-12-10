import { Injectable } from '@nestjs/common';
import { BaseHandler, type DomainEvent, SystemActor } from '../../platform';
import { PenpotQuery } from './penpot.query';
import { PenpotSyncService } from './penpot-sync.service';

// 작업이 바뀌면 디자인 작업의 Penpot 팀을 갖추고 Moda 자리를 맞춘다 (docs/작업장.md 13.7 · 20장, 팀 만들기는 2026-12-10).
// 두 번 불려도 같다. 실패가 남으면 던져 outbox가 다시 시도한다
@Injectable()
export class PenpotSyncHandler extends BaseHandler {
  static readonly TOPIC = 'workshop.room.changed';

  constructor(
    private readonly query: PenpotQuery,
    private readonly sync: PenpotSyncService,
  ) {
    super();
  }

  async handle(event: DomainEvent): Promise<void> {
    const { roomId } = event.data;
    if (typeof roomId !== 'string') return;
    // 팀이 없는 디자인 작업(Moda가 연 작업 포함)은 팀부터 만든다 (2026-12-10)
    if (!(await this.query.designRoom(new SystemActor(), event.spaceId, roomId))) return;
    await this.sync.ensureTeam(event.spaceId, roomId);
  }
}
