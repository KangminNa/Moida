import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Forbidden } from '../base/errors';
import type { HttpRequest } from './http-types';

// 쿠키로 쓰는 바깥 화면(회원 가입 · 로그인 · 검색 · 구독)의 쓰기를 같은 사이트에서 온 것만 받는다 (2026-12-05, 예전 search의 ReaderGuard).
// 쓰기(POST · PUT · PATCH · DELETE)는 Sec-Fetch-Site가 cross-site면 막고, Origin이 있으면 이 요청이 온 출처여야 한다.
// 쿠키는 SameSite=Lax, 본문은 JSON만 읽는다 (HttpSetup): 다른 사이트의 폼은 JSON을 보내지 못하고 fetch는 CORS를 열지 않아 막힌다.
// 누구인지 정하는 일은 하지 않는다 (account의 ActorGuard)
@Injectable()
export class SameSiteGuard implements CanActivate {
  private static readonly READS = new Set(['GET', 'HEAD', 'OPTIONS']);

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<HttpRequest>();
    if (SameSiteGuard.READS.has(request.method.toUpperCase())) return true;
    const origin = request.headers.origin;
    if (String(request.headers['sec-fetch-site'] ?? '') === 'cross-site')
      throw new Forbidden('origin', '이 사이트에서 연 화면에서만 쓸 수 있어요');
    if (typeof origin === 'string' && origin !== SameSiteGuard.originOf(request))
      throw new Forbidden('origin', '이 사이트에서 연 화면에서만 쓸 수 있어요');
    return true;
  }

  /** 요청이 온 출처: 앞단 프록시의 X-Forwarded-Host(첫 값)나 Host */
  static originOf(req: HttpRequest): string {
    const raw = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '');
    return `${req.protocol}://${raw.split(',')[0]?.trim().toLowerCase() ?? ''}`;
  }
}
