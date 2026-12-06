import { Body, Controller, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { type Actor, CurrentActor, SameSiteGuard } from '../../platform';
import type { ItemView, SuggestionView } from '../item/item.view';
import { AcceptSuggestionInput, CloseSuggestionInput } from './suggestion.input';
import { SuggestionService } from './suggestion.service';

// AI 제안 (docs/작업장.md 14.5, W3e-1). 관리자와 회원이 같은 길 (읽기는 GET api/room-items/:id의 suggestions)
//   POST api/room-suggestions/:id/close  { version, accepted, dropped } → 닫은 제안 (edit 권한 이상, 이미 닫힘 · 버전 다름 409)
//   POST api/room-suggestions/:id/accept { version } → 새 판이 붙은 결과물 (모두 받기 K2b, 19.4. 409 suggestion_stale · draft_ahead · 이미 닫힘 · 버전 다름)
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

  @Post('room-suggestions/:id/accept')
  @HttpCode(200)
  accept(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<ItemView> {
    return this.service.acceptAll(actor, AcceptSuggestionInput.from(id, body));
  }
}
