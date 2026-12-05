import { Injectable } from '@nestjs/common';
import { BaseHandler, type DomainEvent, SystemActor } from '../../platform';
import { ReviewService } from './review.service';

// 버전이 저장되면 검토를 줄 세운다 (docs/작업장.md 14.6): "검토 먼저"를 켠 작업의 회원 · 에이전트 버전만. 두 번 불려도 하나
@Injectable()
export class ReviewQueueHandler extends BaseHandler {
  static readonly TOPIC = 'workshop.item.versioned';

  constructor(private readonly service: ReviewService) {
    super();
  }

  async handle(event: DomainEvent): Promise<void> {
    const { itemId, n, byKind } = event.data;
    if (typeof itemId !== 'string' || typeof n !== 'number') return;
    await this.service.queue(new SystemActor(), event.spaceId, itemId, n, String(byKind));
  }
}
