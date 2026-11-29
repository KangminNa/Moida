import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Req,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { type Actor, CurrentActor, type HttpRequest, type HttpResponse } from '../../platform';
import { DataEditInput, DataListInput, DataRowInput, DataWriteInput } from '../data/app-data.input';
import { AppDataQuery } from '../data/app-data.query';
import { AppDataService } from '../data/app-data.service';
import type { AppRowsView, AppRowView } from '../data/app-data.view';
import { FunctionGuard } from '../guard/function.guard';
import { FunctionFileInput, ModuleCallInput } from './app-function.input';
import { AppFunctionQuery } from './app-function.query';
import type { FunctionEgressView } from './app-function.view';
import { FunctionModuleService } from './function-module.service';

// 함수 칸 쪽 입구 (docs/앱함수.md 3 · 4장): 함수 칸의 Deno(moida.*)와 나가는 프록시(fn-egress)가 이번 호출의 토큰으로 부른다.
// 요청자는 FunctionGuard가 정한 FunctionActor뿐이고(토큰이 없으면 401), 닿는 곳은 그 앱의 데이터 · 지금 코드 · 나갈 주소뿐이다.
// 기본 도메인에만 있다 (HostGate가 앱 도메인에 열지 않는다). compose에서는 함수 칸이 내부망(fn-internal)으로 부른다.
//   GET    api/fn/files/:hash          지금 코드의 파일 하나 (함수 칸이 받아 둔다)
//   GET    api/fn/egress               이 호출 앱의 outbound (나가는 프록시가 묻는다)
//   GET    api/fn/data/:table          줄 읽기 (조건 · 정렬 · 개수는 회원 쪽과 같다)
//   POST   api/fn/data/:table          줄 넣기
//   PATCH  api/fn/data/:table/:id      줄 고치기
//   DELETE api/fn/data/:table/:id      줄 지우기
//   POST   api/fn/modules/:plugin/:action   붙인 모듈의 동작 (moida.json modules에 적고 켜진 플러그인의 방문자 동작만)
@Controller('api/fn')
@UseGuards(FunctionGuard)
export class FunctionGateController {
  constructor(
    private readonly functions: AppFunctionQuery,
    private readonly query: AppDataQuery,
    private readonly data: AppDataService,
    private readonly modules: FunctionModuleService,
  ) {}

  @Get('files/:hash')
  async file(
    @CurrentActor() actor: Actor,
    @Param('hash') hash: string,
    @Res({ passthrough: true }) res: HttpResponse,
  ): Promise<StreamableFile> {
    const stream = await this.functions.file(actor, FunctionFileInput.from(hash));
    res.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(stream, { type: 'application/octet-stream' });
  }

  @Get('egress')
  egress(@CurrentActor() actor: Actor): Promise<FunctionEgressView> {
    return this.functions.egress(actor);
  }

  @Get('data/:table')
  list(
    @CurrentActor() actor: Actor,
    @Param('table') table: string,
    @Req() req: HttpRequest,
  ): Promise<AppRowsView> {
    return this.query.fnList(actor, DataListInput.from(table, req.query));
  }

  @Post('data/:table')
  @HttpCode(201)
  insert(
    @CurrentActor() actor: Actor,
    @Param('table') table: string,
    @Body() body: unknown,
  ): Promise<AppRowView> {
    return this.data.fnInsert(actor, DataWriteInput.from(table, body));
  }

  @Patch('data/:table/:id')
  update(
    @CurrentActor() actor: Actor,
    @Param('table') table: string,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<AppRowView> {
    return this.data.fnUpdate(actor, DataEditInput.from(table, id, body));
  }

  @Delete('data/:table/:id')
  @HttpCode(204)
  delete(
    @CurrentActor() actor: Actor,
    @Param('table') table: string,
    @Param('id') id: string,
  ): Promise<void> {
    return this.data.fnDelete(actor, DataRowInput.from(table, id));
  }

  @Post('modules/:plugin/:action')
  @HttpCode(200)
  module(
    @CurrentActor() actor: Actor,
    @Param('plugin') plugin: string,
    @Param('action') action: string,
    @Body() body: unknown,
  ): Promise<unknown> {
    return this.modules.call(actor, ModuleCallInput.from(plugin, action, body));
  }
}
