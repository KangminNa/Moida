import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import { ReaderGuard } from '../reader/reader.guard';
import {
  SubscribeInput,
  SubscriptionChangeInput,
  SubscriptionIdInput,
  UnsubscribeInput,
} from './subscription.input';
import { SubscriptionQuery } from './subscription.query';
import { SubscriptionService } from './subscription.service';
import type { SubscriptionListView, SubscriptionView, UnsubscribeView } from './subscription.view';
import { UnsubscribeQuery } from './unsubscribe.query';

// 구독 (docs/검색.md 13d). 가입한 사람 본인만 (ReaderGuard)
//   GET    api/subscriptions            → { subscriptions, requests, limits }
//   POST   api/subscriptions            { q, cadence, format, replace? } → 201 구독. 한도가 차면 409 subscription_exists,
//                                       같은 검색이면 409 already_subscribed, 메일을 보낼 수 없으면 422 mail_closed
//   PATCH  api/subscriptions/:id        { cadence, format, version }
//   DELETE api/subscriptions/:id        204 그만 받기
@Controller('api/subscriptions')
@UseGuards(ReaderGuard)
export class SubscriptionController {
  constructor(
    private readonly query: SubscriptionQuery,
    private readonly service: SubscriptionService,
  ) {}

  @Get()
  mine(@CurrentActor() actor: Actor): Promise<SubscriptionListView> {
    return this.query.mine(actor);
  }

  @Post()
  subscribe(@CurrentActor() actor: Actor, @Body() body: unknown): Promise<SubscriptionView> {
    return this.service.subscribe(actor, SubscribeInput.from(body));
  }

  @Patch(':id')
  change(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<SubscriptionView> {
    return this.service.change(actor, SubscriptionChangeInput.from(id, body));
  }

  @Delete(':id')
  @HttpCode(204)
  stop(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<void> {
    return this.service.stop(actor, SubscriptionIdInput.from(id));
  }
}

// 메일의 해지 링크 (로그인 없이, t = 구독 id + 서명)
//   GET  api/subscriptions/unsubscribe?t=  → { q, status } (화면이 단추를 보인다. GET은 아무것도 바꾸지 않는다), 틀린 t는 404
//   POST api/subscriptions/unsubscribe?t=  → 204 늘 같음 (메일 앱의 원클릭 해지 List-Unsubscribe-Post도 여기로)
@Controller('api/subscriptions/unsubscribe')
export class UnsubscribeController {
  constructor(
    private readonly query: UnsubscribeQuery,
    private readonly service: SubscriptionService,
  ) {}

  @Get()
  look(@Query('t') t: unknown): Promise<UnsubscribeView> {
    return this.query.look(UnsubscribeInput.from(t));
  }

  @Post()
  @HttpCode(204)
  unsubscribe(@Query('t') t: unknown): Promise<void> {
    return this.service.unsubscribe(UnsubscribeInput.from(t));
  }
}
