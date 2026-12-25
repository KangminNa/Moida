import type { IncomingMessage, ServerResponse } from 'node:http';
import { pipeline } from 'node:stream/promises';
import { Controller, Delete, Get, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import { type Actor, CurrentActor, type HttpRequest, RequestTrace } from '../../platform';
import { RelayInput } from './connector-relay.input';
import { ConnectorRelayService } from './connector-relay.service';

type RelayHttp = IncomingMessage & { body?: unknown };

// 원격 MCP 이어 주기: /mcp/x/<이름> (작업 토큰으로만). 답은 읽지 않고 흘려 보낸다 (JSON · SSE).
// GET(서버가 먼저 보내는 알림)은 열지 않는다: 405면 MCP 클라이언트는 없이 지낸다
@Controller('mcp/x')
export class ConnectorRelayController {
  private static readonly BACK = ['content-type', 'mcp-session-id', 'mcp-protocol-version'];

  constructor(private readonly relay: ConnectorRelayService) {}

  @Get(':name')
  @HttpCode(405)
  listen(): void {}

  @Post(':name')
  post(
    @CurrentActor() actor: Actor,
    @Param('name') name: string,
    @Req() req: RelayHttp,
    @Res() res: ServerResponse,
  ): Promise<void> {
    return this.pass(actor, RelayInput.from(name, 'POST', req.headers, req.body), req, res);
  }

  @Delete(':name')
  remove(
    @CurrentActor() actor: Actor,
    @Param('name') name: string,
    @Req() req: RelayHttp,
    @Res() res: ServerResponse,
  ): Promise<void> {
    return this.pass(actor, RelayInput.from(name, 'DELETE', req.headers, null), req, res);
  }

  private async pass(
    actor: Actor,
    ask: RelayInput,
    req: RelayHttp,
    res: ServerResponse,
  ): Promise<void> {
    RequestTrace.note(req as unknown as HttpRequest, ask.said);
    const gone = new AbortController();
    res.on('close', () => gone.abort());
    const answer = await this.relay.forward(actor, ask, gone.signal);
    res.statusCode = answer.statusCode ?? 502;
    for (const key of ConnectorRelayController.BACK) {
      const value = answer.headers[key];
      if (typeof value === 'string') res.setHeader(key, value);
    }
    // 앞의 프록시가 SSE를 모아 두지 않게
    res.setHeader('x-accel-buffering', 'no');
    res.flushHeaders();
    // 받는 쪽이 끊거나 바깥이 끊으면 여기서 끝난다 (머리글은 이미 나갔다)
    await pipeline(answer, res).catch(() => res.destroy());
  }
}
