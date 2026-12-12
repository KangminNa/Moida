import { Injectable } from '@nestjs/common';
import { BaseHandler, type DomainEvent, SystemActor } from '../../platform';
import { DriveFolderService } from './drive-folder.service';
import { MirrorInput } from './drive-mirror.input';
import { DriveMirrorService } from './drive-mirror.service';

// 프로젝트로 정리한 찾기 흐름의 문서(task.web_find.filed)를 프로젝트 폴더에 비춘다 (2026-12-12).
// 차례가 끝날 때마다 같은 문서의 새 버전. 이벤트 칸만 읽고 보낸 모듈을 가져오지 않는다. 두 번 와도 같다.
// 새 프로젝트로 정리하면 프로젝트 이벤트(task.project.changed)와 함께 오는데, 이벤트는 순서대로 처리된다는 보장이 없다:
// 프로젝트 폴더를 먼저 갖춘다 (두 번 불려도 같고, 관리자가 휴지통에 보낸 폴더는 되살리지 않는다)
@Injectable()
export class FindMirrorHandler extends BaseHandler {
  static readonly TOPIC = 'task.web_find.filed';

  constructor(
    private readonly folders: DriveFolderService,
    private readonly mirrors: DriveMirrorService,
  ) {
    super();
  }

  async handle(event: DomainEvent): Promise<void> {
    const { projectId, projectName } = event.data;
    if (typeof projectId === 'string' && typeof projectName === 'string')
      await this.folders.ensureProject(event.spaceId, projectId, projectName);
    await this.mirrors.mirror(
      new SystemActor(),
      event.spaceId,
      MirrorInput.fromWebFind(event.data),
    );
  }
}
