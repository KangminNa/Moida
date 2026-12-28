import { Controller, Get } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import { HubDirectQuery } from './hub-direct.query';
import type { HubDirectView } from './hub-direct.view';

// 콘솔의 직접 연 세션 (docs/허브.md 5p-4): 보기만. 멈추기 · 허락 · 말 보내기는 그 컴퓨터의 터미널에서 한다
@Controller('api/direct-sessions')
export class HubDirectController {
  constructor(private readonly query: HubDirectQuery) {}

  @Get()
  list(@CurrentActor() actor: Actor): Promise<HubDirectView> {
    return this.query.list(actor);
  }
}
