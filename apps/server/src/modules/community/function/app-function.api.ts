import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { type Actor, CurrentActor, type HttpRequest } from '../../platform';
import { MemberGuard } from '../guard/member.guard';
import { MemberPlace } from '../member/member.input';
import { FunctionAppInput, FunctionCallInput, HookInput, SecretInput } from './app-function.input';
import { AppFunctionQuery } from './app-function.query';
import { AppFunctionService } from './app-function.service';
import type { AppFunctionsView, FunctionCallView, HookAnswerView } from './app-function.view';
import { FunctionCallService } from './function-call.service';

// 앱 함수 부르기 · 관리 (docs/앱함수.md 4 · 6장, 원칙 11). 함수의 코드는 서버가 아니라 함수 칸에서 돈다.
//   POST   api/community/fn/:name                            앱 화면(moida.fn): 앱 도메인, 회원이면 그 회원으로 (call 규칙)
//   POST   api/fn-hooks/:appId/:name                         웹훅: 본문 그대로(256KB), 서명 확인은 함수가 비밀값으로
//   GET    api/community/admin/:appId/functions              관리자: 함수 · 계기 · 나갈 주소 · 비밀 이름 · 최근 호출
//   POST   api/community/admin/:appId/functions/:name/run    관리자: 시험 호출 (앱 자신으로)
//   PUT    api/community/admin/:appId/secrets/:name          관리자: 비밀값 넣기 { value } (선언한 이름만)
//   DELETE api/community/admin/:appId/secrets/:name          관리자: 비밀값 지우기
@Controller('api/community/fn')
@UseGuards(MemberGuard)
export class FunctionScreenController {
  constructor(private readonly calls: FunctionCallService) {}

  @Post(':name')
  @HttpCode(200)
  call(
    @CurrentActor() actor: Actor,
    @Param('name') name: string,
    @Body() body: unknown,
    @Req() req: HttpRequest,
  ): Promise<FunctionCallView> {
    return this.calls.call(actor, MemberPlace.from(req), FunctionCallInput.from(name, body));
  }
}

@Controller('api/fn-hooks')
export class FunctionHookController {
  constructor(private readonly calls: FunctionCallService) {}

  @Post(':appId/:name')
  @HttpCode(200)
  hook(
    @CurrentActor() actor: Actor,
    @Param('appId') appId: string,
    @Param('name') name: string,
    @Req() req: HttpRequest,
  ): Promise<HookAnswerView> {
    return this.calls.hook(actor, HookInput.from(appId, name, req));
  }
}

@Controller('api/community/admin/:appId')
export class FunctionAdminController {
  constructor(
    private readonly query: AppFunctionQuery,
    private readonly functions: AppFunctionService,
    private readonly calls: FunctionCallService,
  ) {}

  @Get('functions')
  list(@CurrentActor() actor: Actor, @Param('appId') appId: string): Promise<AppFunctionsView> {
    return this.query.ofApp(actor, FunctionAppInput.from(appId));
  }

  @Post('functions/:name/run')
  @HttpCode(200)
  run(
    @CurrentActor() actor: Actor,
    @Param('appId') appId: string,
    @Param('name') name: string,
    @Body() body: unknown,
  ): Promise<FunctionCallView> {
    return this.calls.adminCall(
      actor,
      FunctionAppInput.from(appId),
      FunctionCallInput.from(name, body),
    );
  }

  @Put('secrets/:name')
  @HttpCode(204)
  setSecret(
    @CurrentActor() actor: Actor,
    @Param('appId') appId: string,
    @Param('name') name: string,
    @Body() body: unknown,
  ): Promise<void> {
    return this.functions.setSecret(actor, SecretInput.from(appId, name, body ?? {}));
  }

  @Delete('secrets/:name')
  @HttpCode(204)
  removeSecret(
    @CurrentActor() actor: Actor,
    @Param('appId') appId: string,
    @Param('name') name: string,
  ): Promise<void> {
    return this.functions.removeSecret(actor, SecretInput.from(appId, name, null));
  }
}
