import { type ArgumentsHost, Catch, HttpException, Injectable, Logger } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { Actor, SystemActor } from '../base/actor';
import { Database } from '../base/database';
import { DomainError } from '../base/errors';
import { SecurityLogService } from '../security/security-log.service';
import type { HttpRequest } from './http-types';
import { RequestTrace } from './request-trace';

// 처리 단계별 실패(DomainError)를 REST 응답으로 바꾼다. 상태 코드는 오류 클래스가 정한다.
// DB 시간 제한에 걸린 오류(잠금 대기 · 긴 쿼리)는 Busy(503)로 바꾼다. 트랜잭션 밖의 읽기에서도 나므로 입구에서 한 번 바꾼다.
// Nest의 HttpException(없는 경로 404 등)은 Nest의 기본 처리에 넘긴다.
// 알 수 없는 오류(우리 버그)는 스택을 요청 번호와 함께 서버 로그에 남기고, 응답에는 번호만 싣는다 (리팩토링 6단계).
// 그 오류와 우리가 던진 5xx(busy 빼고)는 오류 모으기에도 간다 (RequestTrace.fail · trouble → ErrorMarkService, 2026-12-12):
//   500 { code: 'internal', message: '서버 오류예요 (요청 번호 …)', requestId }
//
// 거부된 접근(보안 기록 `access.denied`, 2026-11-15): /api · /mcp · /oauth · /oidc에서 401 · 403 · 429가 나면 남긴다.
// 401은 토큰이나 쿠키를 내민 요청만 (그냥 찾아온 방문자는 남기지 않는다). 모듈이 이미 사건으로 남긴 오류(`recorded`)는 건너뛴다.
// 응답을 늦추지 않게 기다리지 않고, 남기지 못하면 서버 로그에 적는다 (응답은 그대로).
@Catch()
@Injectable()
export class DomainErrorFilter extends BaseExceptionFilter {
  private static readonly DENIED = [401, 403, 429];
  private static readonly WATCHED = /^\/(api|mcp|oauth|oidc)(\/|$)/;
  private static readonly PATH_MAX = 200;
  private readonly logger = new Logger('보안 기록');

  constructor(private readonly security: SecurityLogService) {
    super();
  }

  override catch(error: unknown, host: ArgumentsHost): void {
    const known = error instanceof DomainError ? error : Database.busy(error);
    if (!known && error instanceof HttpException) {
      super.catch(error, host);
      return;
    }
    const http = host.switchToHttp();
    if (!known) {
      this.unknown(error, http.getRequest<HttpRequest>(), http.getResponse());
      return;
    }
    this.recordDenied(known, http.getRequest<HttpRequest>());
    // 우리가 던진 5xx(바깥 서비스 실패 등)도 오류 모으기에 (잠깐 바쁜 busy는 빼고)
    if (known.status >= 500 && known.code !== 'busy')
      RequestTrace.trouble(http.getRequest<HttpRequest>(), known);
    const response = http.getResponse<{
      status(code: number): { json(body: object): void };
    }>();
    response.status(known.status).json(known.toJSON());
  }

  private unknown(
    error: unknown,
    request: HttpRequest,
    response: { headersSent?: boolean; status(code: number): { json(body: object): void } },
  ): void {
    RequestTrace.fail(request, error);
    if (response.headersSent) return;
    const id = RequestTrace.of(request);
    response
      .status(500)
      .json({ code: 'internal', message: `서버 오류예요 (요청 번호 ${id})`, requestId: id });
  }

  private recordDenied(error: DomainError, request: HttpRequest | undefined): void {
    if (!request || error.recorded || !DomainErrorFilter.DENIED.includes(error.status)) return;
    const path = String(request.originalUrl ?? '').split('?')[0] ?? '';
    if (!DomainErrorFilter.WATCHED.test(path)) return;
    const credential = request.headers.authorization
      ? 'bearer'
      : request.headers.cookie
        ? 'cookie'
        : null;
    if (error.status === 401 && !credential) return;
    this.security
      .record(new SystemActor(), {
        space_id: request.actor instanceof Actor ? request.actor.spaceId : null,
        kind: 'access.denied',
        ip: request.ip ?? null,
        user_agent: String(request.headers['user-agent'] ?? '') || null,
        detail: {
          method: request.method,
          path: path.slice(0, DomainErrorFilter.PATH_MAX),
          status: error.status,
          code: error.code,
          credential,
        },
      })
      .catch((failure: unknown) =>
        this.logger.error(`거부된 접근을 남기지 못했어요: ${String(failure)}`),
      );
  }
}
