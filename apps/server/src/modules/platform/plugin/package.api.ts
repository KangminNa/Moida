import { All, Body, Controller, Param, Query, Req, Res, StreamableFile } from '@nestjs/common';
import type { Actor } from '../base/actor';
import { AttemptLimiter } from '../base/attempt-limiter';
import type { ToolAnswer } from '../base/base-tool';
import { EventStream } from '../base/event-stream';
import { CurrentActor } from '../http/current-actor';
import type { HttpRequest, HttpResponse } from '../http/http-types';
import { PackageService } from './package.service';

// 기능 패키지의 API 입구: /api/p/<패키지>/<경로>. 경로와 동작은 패키지의 목록 파일 api가 정한다
// (Nest Controller를 패키지마다 두지 않는다: 패키지는 서버를 다시 시작하지 않고 켜고 끈다).
// 입력은 경로의 값 · 주소의 ?값 · 본문을 합친 것이고, 모양 검사는 동작의 input이 한다.
// 동작이 흘려보내기(EventStream, 플러그인 API 0.18)를 돌려주면 SSE로 열어 둔다 (서버 브라우저 화면).
@Controller('api/p')
export class PackageController {
  constructor(private readonly packages: PackageService) {}

  @All(':plugin/*rest')
  async call(
    @CurrentActor() actor: Actor,
    @Req() request: HttpRequest,
    @Param('plugin') plugin: string,
    @Param('rest') rest: string | readonly string[],
    @Query() query: Record<string, unknown>,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: HttpResponse,
  ): Promise<ToolAnswer | StreamableFile> {
    const path = Array.isArray(rest) ? rest.join('/') : String(rest ?? '');
    const fromBody = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
    // 부른 곳 (플러그인 API 0.11): 방문자가 부르는 동작이 곳마다 횟수를 센다 (앞단 프록시 · 웹이 넘긴 주소, trust proxy)
    const place = request.ip ? AttemptLimiter.place(request.ip) : null;
    const answer = await this.packages.call(
      actor,
      plugin,
      request.method,
      path,
      { ...query, ...fromBody },
      place,
      // 부른 앱 (0.17): HostGate가 앱 도메인 · 공통 앱 도메인(x-moida-app)에서 정한 앱. 기본 도메인이면 없다
      request.appId ?? null,
    );
    if (!(answer instanceof EventStream)) return answer;
    // 압축 · 앞단 버퍼가 모아 두지 않게 (API설계 6장). 끊기면 흘려보내기를 멈춘다
    res.setHeader('Cache-Control', 'no-store, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    const events = answer.readable();
    res.on('close', () => events.destroy());
    return new StreamableFile(events, { type: 'text/event-stream; charset=utf-8' });
  }
}
