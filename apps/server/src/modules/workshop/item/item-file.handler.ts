import { Injectable } from '@nestjs/common';
import { BaseHandler, type DomainEvent, SystemActor } from '../../platform';
import { ItemService } from './item.service';

// 결과물 버전이 저장되면 프로젝트 파일로 알린다 (F2, 2026-12-12): 프로젝트에 묶인 작업이면 workshop.item.filed를 drive가 받는다.
// workshop은 drive를 모른다. 두 번 불려도 drive가 버전 번호로 거른다
@Injectable()
export class ItemFileHandler extends BaseHandler {
  static readonly TOPIC = 'workshop.item.versioned';

  constructor(private readonly service: ItemService) {
    super();
  }

  async handle(event: DomainEvent): Promise<void> {
    const { itemId, n } = event.data;
    if (typeof itemId !== 'string' || typeof n !== 'number') return;
    await this.service.announceFiled(new SystemActor(), event.spaceId, itemId, n);
  }
}
