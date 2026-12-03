import { Injectable } from '@nestjs/common';
import { BaseHandler, type DomainEvent, SystemActor } from '../../platform';
import { AppChangedInput } from './project.input';
import { ProjectService } from './project.service';

// 앱이 생기거나 이름 · 주소가 바뀌거나 지워지면 (app.app.changed) 그 앱의 프로젝트를 맞춘다 (docs/운영.md 13.2).
// task는 app 모듈을 모른다: 이벤트의 이름 · 주소만 쓴다. 두 번 받아도 같다 (앱마다 프로젝트 하나)
@Injectable()
export class ProjectAppHandler extends BaseHandler {
  static readonly TOPIC = 'app.app.changed';

  constructor(private readonly projects: ProjectService) {
    super();
  }

  async handle(event: DomainEvent): Promise<void> {
    await this.projects.syncApp(new SystemActor(), event.spaceId, AppChangedInput.from(event.data));
  }
}
