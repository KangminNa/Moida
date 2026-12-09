import { Injectable } from '@nestjs/common';
import { BaseHandler, type DomainEvent, ExternalFailure, SystemActor } from '../../platform';
import { PenpotQuery } from './penpot.query';
import { PenpotSyncService } from './penpot-sync.service';

// 작업이 바뀌면 Penpot 팀의 Moda 자리를 맞춘다 (docs/작업장.md 13.7 · 20장): Penpot 팀이 있는 디자인 작업만.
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
    const actor = new SystemActor();
    if (!(await this.query.teamOf(actor, event.spaceId, roomId))) return;
    const errors = await this.sync.sync(actor, event.spaceId, roomId);
    if (errors.length > 0) throw new ExternalFailure(`Penpot 맞추기에 실패했어요: ${errors[0]}`);
  }
}
