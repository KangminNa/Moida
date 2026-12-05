import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Cookies, Forbidden, type HttpRequest, VisitorActor } from '../../platform';
import { ReaderPlace } from './reader.input';
import { ReaderQuery } from './reader.query';
import { ReaderService } from './reader.service';
import { ReaderSession } from './reader-session';

// 검색의 요청자 (docs/검색.md 13b): 가입 · 검색 · 글 컨트롤러에만 붙고, 전체 요청자(account ActorGuard) 다음에 돈다.
// 기본 도메인 요청(HostGate의 siteSpaceId)이고 방문자일 때만 moida_reader 쿠키를 읽어 ReaderActor로 정한다
// (관리자로 로그인했으면 관리자 그대로). 가입한 사람은 권한이 없어 관리 API · MCP에 닿지 않는다.
// 쓰기(POST · PUT · DELETE)는 다른 사이트에서 온 요청(Sec-Fetch-Site: cross-site)을 막고, Origin이 있으면 이 사이트의 출처여야 한다.
// 쿠키는 SameSite=Lax, 본문은 JSON만 읽는다 (HttpSetup): 다른 사이트의 폼은 JSON을 보내지 못하고 fetch는 CORS를 열지 않아 막힌다
@Injectable()
export class ReaderGuard implements CanActivate {
  private static readonly READS = new Set(['GET', 'HEAD', 'OPTIONS']);

  constructor(
    private readonly query: ReaderQuery,
    private readonly service: ReaderService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<HttpRequest>();
    if (!ReaderGuard.READS.has(request.method.toUpperCase())) ReaderGuard.assertSameSite(request);
    // ActorGuard는 방문자면 request.actor를 비워 둔다 (current-actor가 방문자로 채운다)
    const visitor = request.actor === undefined || request.actor instanceof VisitorActor;
    if (!visitor || !request.siteSpaceId) return true;
    const token = Cookies.read(request, ReaderSession.COOKIE);
    if (!token) return true;
    const reader = await this.query.actorFor(token, request.siteSpaceId);
    if (!reader) return true;
    request.actor = reader;
    await this.service.seen(token);
    return true;
  }

  private static assertSameSite(request: HttpRequest): void {
    const origin = request.headers.origin;
    if (String(request.headers['sec-fetch-site'] ?? '') === 'cross-site')
      throw new Forbidden('origin', '이 사이트에서 연 화면에서만 쓸 수 있어요');
    if (typeof origin === 'string' && origin !== ReaderPlace.originOf(request))
      throw new Forbidden('origin', '이 사이트에서 연 화면에서만 쓸 수 있어요');
  }
}
