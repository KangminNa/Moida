import { Injectable } from '@nestjs/common';
import { BaseHandler, type DomainEvent, ExternalFailure, SystemActor } from '../../platform';
import { PenpotQuery } from './penpot.query';
import { PenpotSyncService } from './penpot-sync.service';

// 참여 · 작업이 바뀌면 Penpot 팀을 맞춘다 (docs/작업장.md 13.7): 그 작업, 또는 프로젝트의 참여면 그 프로젝트의 디자인 작업들
// (Penpot 팀이 있는 것만). 두 번 불려도 같다. 실패가 남으면 던져 outbox가 다시 시도한다
@Injectable()
export class PenpotSyncHandler extends BaseHandler {
  static readonly TOPICS: readonly string[] = ['workshop.grant.changed', 'workshop.room.changed'];

  constructor(
    private readonly query: PenpotQuery,
    private readonly sync: PenpotSyncService,
  ) {
    super();
  }

  async handle(event: DomainEvent): Promise<void> {
    const { roomId, projectId } = event.data;
    const actor = new SystemActor();
    const rooms = await this.query.rooms(
      actor,
      event.spaceId,
      typeof roomId === 'string' ? roomId : null,
      typeof projectId === 'string' ? projectId : null,
    );
    const errors: string[] = [];
    for (const id of rooms) errors.push(...(await this.sync.sync(actor, event.spaceId, id)));
    if (errors.length > 0) throw new ExternalFailure(`Penpot 맞추기에 실패했어요: ${errors[0]}`);
  }
}
