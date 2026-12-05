import type { IncomingMessage, ServerResponse } from 'node:http';
import { Controller, Delete, Get, Post, Req, Res } from '@nestjs/common';
import { DeviceQuery } from '../account';
import {
  type Actor,
  CurrentActor,
  type HttpRequest,
  McpEndpoint,
  RequestTrace,
  RoomKeyActor,
  Unauthenticated,
} from '../platform';
import { HookService, TaskQuery } from '../task';
import { McpToolbox } from './mcp-toolbox';
import { ToolTextQuery } from './tool-text/tool-text.query';

type McpRequest = IncomingMessage & { body?: unknown };

// AI 도구가 들어오는 입구 (MCP Streamable HTTP). 연결된 기기의 토큰이나 살아 있는 작업의 작업 토큰이 있어야 한다.
// 작업 토큰은 호출마다 작업이 살아 있는지 task에 묻는다: 취소·완료가 바로 듣게 (account는 task를 모른다).
// 도구 응답의 링크에 쓸 사이트 주소도 여기서 읽어 넘긴다 (사이트 주소는 account 모듈의 것).
// 토큰이 없거나 끊긴 기기면 401과 함께 "어디서 인증받으면 되는지"(보호된 자원 안내 주소)를 알려준다 (MCP 인증 규격).
// 토큰을 내밀었다 거부된 401은 보안 기록에 남는다 (2026-11-15 보안 화면, 오류 처리기가 남긴다)
// 작업 토큰의 도구 호출은 부르기 전에 에이전트 훅 before_tool을 지난다 (task HookService.gate, docs/운영.md D28)
@Controller('mcp')
export class McpController {
  private readonly endpoint: McpEndpoint;

  constructor(
    private readonly devices: DeviceQuery,
    private readonly tasks: TaskQuery,
    toolbox: McpToolbox,
    texts: ToolTextQuery,
    hooks: HookService,
  ) {
    this.endpoint = new McpEndpoint(
      'moida',
      '0.1.0',
      () => toolbox.toolsNow(),
      McpToolbox.INSTRUCTIONS,
      (actor, tools) => texts.describe(actor, tools),
      (actor, tool, args) => hooks.gate(actor, tool, args),
    );
  }

  @Post()
  post(@CurrentActor() actor: Actor, @Req() req: McpRequest, @Res() res: ServerResponse) {
    return this.handle(actor, req, res);
  }

  @Get()
  get(@CurrentActor() actor: Actor, @Req() req: McpRequest, @Res() res: ServerResponse) {
    return this.handle(actor, req, res);
  }

  @Delete()
  remove(@CurrentActor() actor: Actor, @Req() req: McpRequest, @Res() res: ServerResponse) {
    return this.handle(actor, req, res);
  }

  private async handle(actor: Actor, req: McpRequest, res: ServerResponse): Promise<void> {
    const { siteUrl } = await this.devices.addresses(actor);
    // 참여자의 AI 토큰(작업장 W3d)은 ActorGuard가 이미 살아 있는 키만 RoomKeyActor로 만든다
    const known = actor.kind === 'device' || actor instanceof RoomKeyActor;
    if (!known && !(await this.tasks.isLive(actor))) {
      // 몸통과 거부 기록(토큰을 내민 요청이면 보안 기록 access.denied)은 다른 거부처럼 오류 처리기(DomainErrorFilter)가
      res.setHeader(
        'www-authenticate',
        `Bearer resource_metadata="${siteUrl}/.well-known/oauth-protected-resource/mcp"`,
      );
      throw new Unauthenticated(
        '연결된 기기의 토큰이 필요해요. AI 도구에서 이 MCP 서버에 로그인해 주세요',
      );
    }
    // 요청 로그에 부른 도구를 덧붙이고, 알 수 없는 오류는 요청 번호와 함께 서버 로그에 (리팩토링 6단계)
    const traced = req as unknown as HttpRequest;
    await this.endpoint.handle(actor, siteUrl, req, res, req.body, {
      called: (what) => RequestTrace.note(traced, what),
      quiet: () => RequestTrace.quiet(traced),
      failed: (error) => RequestTrace.fail(traced, error),
    });
  }
}
