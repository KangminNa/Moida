import { Injectable } from '@nestjs/common';
import { BaseHandler, type DomainEvent, SystemActor } from '../../platform';
import { MirrorInput } from './drive-mirror.input';
import { DriveMirrorService } from './drive-mirror.service';

// 작업 결과물 버전(workshop.item.filed)을 프로젝트 폴더에 비춘다 (F2, 2026-12-12). 이벤트 칸만 읽고 보낸 모듈을 가져오지 않는다. 두 번 와도 같다
@Injectable()
export class RoomMirrorHandler extends BaseHandler {
  static readonly TOPIC = 'workshop.item.filed';

  constructor(private readonly mirrors: DriveMirrorService) {
    super();
  }

  async handle(event: DomainEvent): Promise<void> {
    await this.mirrors.mirror(
      new SystemActor(),
      event.spaceId,
      MirrorInput.fromRoomItem(event.data),
    );
  }
}
