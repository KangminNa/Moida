import type { INestApplication } from '@nestjs/common';
import { TooLarge } from '../base/errors';
import { Trace } from '../base/trace';
import { HostGate } from './host-gate';
import type { HttpRequest } from './http-types';
import { type RequestLogSink, RequestTrace } from './request-trace';

// 서버와 API 테스트 도구가 똑같이 거는 HTTP 설정 (MoidaApp.api가 건다).
// - 맨 앞에서 요청 번호를 붙이고 요청 로그를 남긴다 (RequestTrace, 리팩토링 6단계).
// - 본문을 읽은 뒤 그 번호 안에서 다음 단계를 부른다 (Trace, 리팩토링 R1): 이 요청이 남긴 이벤트가 같은 번호로 에이전트까지 간다.
//   본문 읽기보다 앞에서 걸면 읽기의 콜백에서 번호가 끊길 수 있어 뒤에 건다.
// - 리버스 프록시 뒤에서 https·접속 IP를 바르게 읽도록, 같은 컴퓨터·내부망의 프록시만 믿는다.
// - 앱 도메인으로 온 요청은 본문을 읽기 전에 HostGate가 거른다 (스토어 3-0): 등록한 경로만 지나고 나머지는 404.
// - 모든 응답은 캐시에 남지 않게(no-store) 하고, 서버 종류를 알리지 않는다.
//   나중에 캐시해도 되는 공개 응답(글 등)은 그 Response에서만 Cache-Control을 바꾼다.
// - JSON 본문은 512KB까지 (save_session 한 번의 최대 크기가 들어가게).
// - zip 본문은 주소가 /code/versions로 끝날 때만 그대로(Buffer) 받고 20MB까지 (스토어 1-6, 앱 코드 올리기).
// - 이미지 본문은 주소가 /assets로 끝날 때만 그대로(Buffer) 받고 10MB까지. 다른 주소로 큰 본문을 보내 서버 메모리를 쓰게 두지 않는다. multipart는 쓰지 않는다. 형식은 머리글이 아니라 파일의 앞부분으로 받는 쪽이 본다.
// - 앱 함수의 웹훅 본문(/api/fn-hooks/…)은 형식과 상관없이 그대로(Buffer) 256KB까지: 보낸 쪽의 서명은 바이트 그대로에 걸려 있다 (docs/앱함수.md 4장).
// - 본문이 한도를 넘으면 다른 오류와 같은 모양으로 413.
/** 본문을 읽을지 고를 때 보는 요청 (Node의 IncomingMessage) */
type UploadRequest = { url?: string; headers: Record<string, string | string[] | undefined> };

// biome-ignore lint/complexity/noStaticOnlyClass: 진입점 두 곳이 같은 설정을 쓰게 하는 한 곳
export class HttpSetup {
  static readonly JSON_LIMIT = '512kb';
  static readonly IMAGE_LIMIT = '10mb';
  static readonly ZIP_LIMIT = '20mb';
  static readonly HOOK_LIMIT = '256kb';

  static apply(app: INestApplication, log?: RequestLogSink): void {
    const express = app.getHttpAdapter().getInstance() as {
      set(key: string, value: unknown): void;
      disable(key: string): void;
      use(
        handler: (
          req: unknown,
          res: { setHeader(name: string, value: string): void },
          next: () => void,
        ) => void,
      ): void;
      use(
        handler: (
          error: { type?: string },
          req: unknown,
          res: { status(code: number): { json(body: object): void } },
          next: (error: unknown) => void,
        ) => void,
      ): void;
    };
    express.set('trust proxy', 'loopback, linklocal, uniquelocal');
    express.use(RequestTrace.middleware(log) as never);
    express.disable('x-powered-by');
    express.use((req, res, next) => {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      HttpSetup.legacyHeaders(req as unknown as HttpRequest);
      next();
    });
    express.use(app.get(HostGate).middleware() as never);
    // Nest가 기본으로 거는 JSON 읽기 대신 한도를 정한 것을 건다 (Express 어댑터의 메서드)
    const parsers = app as unknown as {
      useBodyParser(
        type: 'json' | 'raw',
        options: { limit: string; type?: (req: UploadRequest) => boolean },
      ): void;
    };
    // 웹훅은 JSON 읽기보다 먼저: 서명 확인에 쓰는 바이트를 그대로 넘긴다
    parsers.useBodyParser('raw', { limit: HttpSetup.HOOK_LIMIT, type: HttpSetup.isWebhook });
    parsers.useBodyParser('json', { limit: HttpSetup.JSON_LIMIT });
    parsers.useBodyParser('raw', { limit: HttpSetup.IMAGE_LIMIT, type: HttpSetup.isImageUpload });
    parsers.useBodyParser('raw', { limit: HttpSetup.ZIP_LIMIT, type: HttpSetup.isZipUpload });
    express.use((req, _res, next) => {
      const id = (req as HttpRequest).requestId;
      if (id) Trace.run(id, next);
      else next();
    });
    express.use(HttpSetup.tooLarge);
  }

  /**
   * 옛 이름의 머리글 (2026-11-28 이름 cairn → moida): 옛 러너 · 명령줄 · 앱 화면이 보내는 x-cairn-*을 x-moida-*로 읽는다.
   * 새 이름이 있으면 그대로 둔다. 그 뒤의 코드는 새 이름만 본다
   */
  private static legacyHeaders(req: HttpRequest): void {
    const headers = req.headers as Record<string, string | string[] | undefined>;
    for (const name of Object.keys(headers)) {
      if (!name.startsWith('x-cairn-')) continue;
      const next = `x-moida-${name.slice('x-cairn-'.length)}`;
      if (headers[next] === undefined) headers[next] = headers[name];
    }
  }

  private static isImageUpload(req: UploadRequest): boolean {
    const type = String(req.headers['content-type'] ?? '');
    // 그림을 받는 경로: 글의 사진(…/assets), 사이트 로고(…/logo), 앱 아이콘(…/icon, 스토어 1단계), 앱 표의 그림(…/files, 5MB는 받는 쪽이 본다)
    return type.startsWith('image/') && /\/(?:assets|logo|icon|files)(?:\?|$)/.test(req.url ?? '');
  }

  private static isWebhook(req: UploadRequest): boolean {
    return /^\/api\/fn-hooks\//.test(req.url ?? '');
  }

  private static isZipUpload(req: UploadRequest): boolean {
    const type = String(req.headers['content-type'] ?? '');
    // zip을 받는 경로: 앱 코드 올리기(…/code/versions). 형식은 받는 쪽이 파일의 앞부분(PK)으로 다시 본다
    return (
      /^application\/(?:zip|x-zip-compressed)\b/.test(type) &&
      /\/code\/versions(?:\?|$)/.test(req.url ?? '')
    );
  }

  /** 본문 읽기의 오류. 인자가 넷이어야 Express가 오류 처리기로 부른다 */
  private static tooLarge(
    error: { type?: string },
    _req: unknown,
    res: { status(code: number): { json(body: object): void } },
    next: (error: unknown) => void,
  ): void {
    if (error.type !== 'entity.too.large') {
      next(error);
      return;
    }
    const tooLarge = new TooLarge('너무 큰 요청이에요');
    res.status(tooLarge.status).json(tooLarge.toJSON());
  }
}
