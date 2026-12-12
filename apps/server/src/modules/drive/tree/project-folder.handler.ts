import { Injectable } from '@nestjs/common';
import { BaseHandler, type DomainEvent } from '../../platform';
import { DriveFolderService } from './drive-folder.service';

// 프로젝트를 만들거나 고치면 그 프로젝트의 폴더를 갖춘다 (F1, 2026-12-12). 보관한 프로젝트는 건드리지 않는다.
// drive는 task를 가져오지 않고 이벤트의 칸(projectId · name · archived)만 읽는다. 두 번 불려도 같다
@Injectable()
export class ProjectFolderHandler extends BaseHandler {
  static readonly TOPIC = 'task.project.changed';

  constructor(private readonly folders: DriveFolderService) {
    super();
  }

  async handle(event: DomainEvent): Promise<void> {
    const { projectId, name, archived } = event.data;
    if (typeof projectId !== 'string' || typeof name !== 'string' || archived === true) return;
    await this.folders.ensureProject(event.spaceId, projectId, name);
  }
}
