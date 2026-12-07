import { Body, Controller, Get, HttpCode, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { type Actor, CurrentActor, SameSiteGuard } from '../../platform';
import { ProjectIdInput } from '../project/project.input';
import {
  CreateServiceKeyInput,
  ServiceKeyIdInput,
  UpdateServiceKeyInput,
} from './service-key.input';
import { ServiceKeyQuery } from './service-key.query';
import { ServiceKeyService } from './service-key.service';
import type {
  ServiceKeyListView,
  ServiceKeyMadeView,
  ServiceKeySecretsView,
  ServiceKeyView,
} from './service-key.view';
import type { ServiceRunListView } from './service-run.view';

// 바깥 연결 키 (관리자, docs/바깥연결.md, 2026-12-07)
//   GET   api/projects/:id/service-keys        → 살아 있는 키와 큐 · 이번 달 쓴 돈, 바깥 서비스가 부를 주소
//   POST  api/projects/:id/service-keys        { requestId, label, budgetUsd, webhookUrl?, concurrency?, queueMax? }
//                                              → 201 { key, token, requestSecret, webhookSecret, endpoint } (원문은 이 응답에 한 번)
//   PATCH api/service-keys/:id                 { version, label?, budgetUsd?, webhookUrl?, concurrency?, queueMax? }
//   POST  api/service-keys/:id/revoke          → 끊은 키 (기다리거나 도는 요청은 거둔다)
//   GET   api/service-keys/:id/runs            → 최근 요청 50개
//   GET   api/service-keys/:id/secrets         → 요청 · 웹훅 서명 비밀 (서버 키에서 만든다)
@Controller('api')
@UseGuards(SameSiteGuard)
export class ServiceKeyController {
  constructor(
    private readonly query: ServiceKeyQuery,
    private readonly service: ServiceKeyService,
  ) {}

  @Get('projects/:id/service-keys')
  list(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<ServiceKeyListView> {
    return this.query.list(actor, ProjectIdInput.from({ id }).id);
  }

  @Post('projects/:id/service-keys')
  create(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<ServiceKeyMadeView> {
    return this.service.create(
      actor,
      ProjectIdInput.from({ id }).id,
      CreateServiceKeyInput.from(body),
    );
  }

  @Patch('service-keys/:id')
  edit(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<ServiceKeyView> {
    return this.service.edit(actor, UpdateServiceKeyInput.from(id, body));
  }

  @Post('service-keys/:id/revoke')
  @HttpCode(200)
  revoke(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<ServiceKeyView> {
    return this.service.revoke(actor, ServiceKeyIdInput.from(id).id);
  }

  @Get('service-keys/:id/runs')
  runs(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<ServiceRunListView> {
    return this.query.runs(actor, ServiceKeyIdInput.from(id).id);
  }

  @Get('service-keys/:id/secrets')
  secrets(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<ServiceKeySecretsView> {
    return this.query.secrets(actor, ServiceKeyIdInput.from(id).id);
  }
}
