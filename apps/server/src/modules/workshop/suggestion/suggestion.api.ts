import { Body, Controller, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { type Actor, CurrentActor, SameSiteGuard } from '../../platform';
import type { SuggestionView } from '../item/item.view';
import { CloseSuggestionInput } from './suggestion.input';
import { SuggestionService } from './suggestion.service';

// AI 제안 (docs/작업장.md 14.5, W3e-1). 관리자와 회원이 같은 길 (읽기는 GET api/room-items/:id의 suggestions)
//   POST api/room-suggestions/:id/close  { version, accepted, dropped } → 닫은 제안 (edit 권한 이상, 이미 닫힘 · 버전 다름 409)
@Controller('api')
@UseGuards(SameSiteGuard)
export class SuggestionController {
  constructor(private readonly service: SuggestionService) {}

  @Post('room-suggestions/:id/close')
  @HttpCode(200)
  close(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<SuggestionView> {
    return this.service.close(actor, CloseSuggestionInput.from(id, body));
  }
}
