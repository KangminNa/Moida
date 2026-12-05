import { Injectable } from '@nestjs/common';
import { BaseHandler, type DomainEvent, SystemActor } from '../../platform';
import { TemplateService } from './template.service';

// 글의 새 판이 저장되면 작업이 고른 글 템플릿의 규칙으로 검사해 남긴다 (docs/작업장.md 15.1). 저장은 막지 않는다. 두 번 불려도 같다
@Injectable()
export class TemplateCheckHandler extends BaseHandler {
  static readonly TOPIC = 'workshop.item.versioned';

  constructor(private readonly service: TemplateService) {
    super();
  }

  async handle(event: DomainEvent): Promise<void> {
    const { itemId, n } = event.data;
    if (typeof itemId !== 'string' || typeof n !== 'number') return;
    await this.service.check(new SystemActor(), event.spaceId, itemId, n);
  }
}
