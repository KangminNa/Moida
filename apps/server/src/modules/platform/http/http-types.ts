import type { StillAllowed } from '../base/still-allowed';

// Express 요청·응답 중 Controller·Guard가 쓰는 부분. 외부(Express) 객체의 모양을 가리키는 타입이라
// 여기 한 곳에만 두고, 진입 계층은 이것만 쓴다.

/** 들어온 HTTP 요청 */
export type HttpRequest = {
  method: string;
  /** 경로와 쿼리 (앞에서 바뀌기 전 그대로) */
  originalUrl?: string;
  headers: Record<string, unknown>;
  query: Record<string, unknown>;
  ip?: string;
  protocol: string;
  actor?: unknown;
  /** 로그인으로 온 요청이면 그 로그인이 아직 살아 있는지 다시 묻는 길 (열어 두는 연결이 쓴다) */
  still?: StillAllowed;
  /** 요청 번호 (RequestTrace가 맨 앞에서 붙인다) */
  requestId?: string;
  /** 요청 로그에 덧붙일, 이 요청이 한 일 (MCP 도구 이름) */
  traced?: string;
  /** 성공하면 요청 로그에 남기지 않는다 (러너가 되풀이해 묻는 MCP 도구의 성공, BaseTool.polled) */
  quiet?: boolean;
  /** 기본 도메인의 공간 (HostGate, 2026-11-26: 검색의 가입 · 약관이 어느 공간인지) */
  siteSpaceId?: string;
};

/** 본문을 흘려 읽는 요청 (JSON으로 읽지 않은 본문: 결과물 올리기). 받는 쪽이 크기를 세며 읽는다 */
export type HttpUpload = HttpRequest & AsyncIterable<Uint8Array>;

/** 나가는 HTTP 응답 (머리글, 쿠키, 다른 주소로 보내기) */
export type HttpResponse = {
  setHeader(name: string, value: string): void;
  cookie(name: string, value: string, options: object): void;
  clearCookie(name: string, options: object): void;
  redirect(status: number, url: string): void;
  /** 응답이 끝나거나 끊겼을 때 (흘려보내기를 멈춘다) */
  on(event: 'close', listener: () => void): void;
};
