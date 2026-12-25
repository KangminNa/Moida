import type { ServerResponse } from 'node:http';
import { Controller, Get, Req, Res } from '@nestjs/common';
import type { Actor } from '../base/actor';
import { watchAccess } from '../base/still-allowed';
import { CurrentActor } from '../http/current-actor';
import type { HttpRequest } from '../http/http-types';
import { ChangeStream } from './change-stream';

// 콘솔의 변경 알림 (SSE). 신호({ topic, id })만 보내고, 화면은 REST로 다시 읽는다. 관리자와 팀원만:
// 팀원도 팀의 세션 · 대화 · 컴퓨터를 보고(O5a), 내용은 REST가 그 사람에게 다시 거른다.
// HttpSetup이 모든 응답에 no-store를 걸지만 여기서는 no-transform까지 필요하다.
// 없으면 Next의 압축이 스트림을 모아 두었다가 끝날 때 한꺼번에 보낸다 (Next 16.4.2에서 시험, API설계 6장).
@Controller('api/stream')
export class StreamController {
  private static readonly KEEP_ALIVE_MS = 25_000;

  constructor(private readonly changes: ChangeStream) {}

  @Get()
  async open(
    @CurrentActor() actor: Actor,
    @Req() request: HttpRequest,
    @Res() res: ServerResponse,
  ): Promise<void> {
    actor.assertPerson();
    let closed = false;
    let stop = (): void => {};
    let keepAlive: NodeJS.Timeout | undefined;
    let unwatch = (): void => {};
    const leave = (): void => {
      closed = true;
      clearInterval(keepAlive);
      unwatch();
      stop();
    };
    // 연결이 끊긴 것은 응답의 close로 안다 (요청의 close는 요청을 다 읽었을 때도 난다).
    // 구독을 기다리는 사이에 끊겨도 놓치지 않게 먼저 건다
    res.on('close', leave);
    // 그만 받은 뒤에 끝낸다: 끝낸 응답에 또 쓰면 오류가 난다
    const end = (): void => {
      leave();
      res.end();
    };
    stop = await this.changes.subscribe((signal) => {
      if (signal.spaceId !== actor.spaceId) return;
      // 보는 사람이 바뀌었다 (내보냄 · 로그아웃 · 비밀번호). 끝내면 브라우저가 다시 이으며 누구인지 다시 확인받는다
      if (signal.id === actor.id) end();
      else res.write(`data: ${JSON.stringify({ topic: signal.topic, id: signal.id })}\n\n`);
    }, end);
    if (closed) {
      stop();
      return;
    }
    // 끊은 기기로 연 로그인처럼 신호 없이 끝난 것도 (2026-12-25)
    if (request.still) unwatch = watchAccess(request.still, end);
    keepAlive = setInterval(() => res.write(': 연결 유지\n\n'), StreamController.KEEP_ALIVE_MS);
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      Connection: 'keep-alive',
    });
    res.write(': 연결됨\n\n');
  }
}
