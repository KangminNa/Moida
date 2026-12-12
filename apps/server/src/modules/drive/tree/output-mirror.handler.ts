import { Injectable } from '@nestjs/common';
import { BaseHandler, type DomainEvent, SystemActor } from '../../platform';
import { MirrorInput } from './drive-mirror.input';
import { DriveMirrorService } from './drive-mirror.service';

// 결과물(task.output.filed)을 프로젝트 폴더에 비춘다 (F2, 2026-12-12). 이벤트 칸만 읽고 보낸 모듈을 가져오지 않는다. 두 번 와도 같다
@Injectable()
export class OutputMirrorHandler extends BaseHandler {
  static readonly TOPIC = 'task.output.filed';

  constructor(private readonly mirrors: DriveMirrorService) {
    super();
  }

  async handle(event: DomainEvent): Promise<void> {
    await this.mirrors.mirror(new SystemActor(), event.spaceId, MirrorInput.fromOutput(event.data));
  }
}
