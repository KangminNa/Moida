import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import type { ExternalToolView } from '../external-tool/external-tool.view';
import { AddConnectInput, FindConnectInput } from './connect.input';
import { ConnectQuery } from './connect.query';
import { ConnectService } from './connect.service';
import type { ConnectFoundView } from './connect.view';
import { KnownServicesQuery } from './known-services.query';
import type { KnownServicesView } from './known-services.view';

// 연결 둘러보기 · 찾기 · 더하기 (docs/MCP.md 13장, 관리자만). 더한 뒤의 로그인 · 키 · 끄기는 api/external-tools
@Controller('api/services')
export class ConnectController {
  constructor(
    private readonly query: ConnectQuery,
    private readonly service: ConnectService,
    private readonly known: KnownServicesQuery,
  ) {}

  @Get()
  list(@CurrentActor() actor: Actor): Promise<KnownServicesView> {
    return this.known.list(actor);
  }

  @Get('find')
  find(@CurrentActor() actor: Actor, @Query() query: unknown): Promise<ConnectFoundView> {
    return this.query.find(actor, FindConnectInput.from(query));
  }

  @Post()
  async add(@CurrentActor() actor: Actor, @Body() body: unknown): Promise<ExternalToolView> {
    return (await this.service.add(actor, AddConnectInput.from(body))).view();
  }
}
