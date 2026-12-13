import { Injectable } from '@nestjs/common';
import { BaseHandler, type DomainEvent, SystemActor } from '../../platform';
import { DriveFolderService } from './drive-folder.service';
import { MirrorInput } from './drive-mirror.input';
import { DriveMirrorService } from './drive-mirror.service';

// 결과물(task.output.filed)을 프로젝트 폴더에 비춘다 (F2, 2026-12-12). 이벤트 칸만 읽고 보낸 모듈을 가져오지 않는다. 두 번 와도 같다.
// 대화를 프로젝트로 열면 프로젝트 이벤트(task.project.changed)와 함께 오는데, 이벤트는 순서대로 처리된다는 보장이 없다:
// projectName이 있으면 프로젝트 폴더를 먼저 갖춘다 (2026-12-13, 관리자가 휴지통에 보낸 폴더는 되살리지 않는다)
@Injectable()
export class OutputMirrorHandler extends BaseHandler {
  static readonly TOPIC = 'task.output.filed';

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
    await this.mirrors.mirror(new SystemActor(), event.spaceId, MirrorInput.fromOutput(event.data));
  }
}
