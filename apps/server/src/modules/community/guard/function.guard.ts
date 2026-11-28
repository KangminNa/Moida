import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { FunctionActor, type HttpRequest, SecretBox } from '../../platform';
import { FunctionToken } from '../function/function-token.policy';

// 앱 함수의 요청자 (docs/앱함수.md 3장, 원칙 11). api/fn 컨트롤러에만 붙는다: 함수 칸의 Deno · 나가는 프록시(fn-egress)가
// 이번 호출의 토큰(Authorization: Bearer)을 실어 부르고, 서버 키로 봉인한 토큰이 맞고 만료 전이면 FunctionActor로 정한다.
// 토큰이 없거나 틀리면 요청자는 방문자 그대로라 Service의 FunctionActor.require가 401로 막는다.
// 앱 도메인으로 온 요청은 보지 않는다 (api/fn은 HostGate가 앱 도메인에 열지 않는다)
@Injectable()
export class FunctionGuard implements CanActivate {
  private readonly token: FunctionToken;

  constructor(box: SecretBox) {
    this.token = new FunctionToken(box);
  }

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<HttpRequest>();
    if (request.appHost !== undefined) return true;
    const claims = this.token.read(request.headers.authorization, new Date());
    if (claims)
      request.actor = new FunctionActor(claims.appId, claims.spaceId, claims.memberId, claims.fn);
    return true;
  }
}
