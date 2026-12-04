import { BaseRequest, type HttpRequest } from '../../platform';

// 검색 입력 (docs/검색.md 13.3). REST(?q=&limit=)와 MCP search_cards({ q, limit })가 같은 칸을 받는다

/** 질문 하나 */
export class SearchInput extends BaseRequest {
  static readonly Q_MAX = 200;
  static readonly LIMIT_MAX = 30;

  private constructor(
    readonly q: string,
    readonly limit: number,
  ) {
    super();
  }

  /** 쿼리 문자열의 limit은 글자로 온다: 숫자 모양이면 수로 읽는다 */
  static from(raw: unknown): SearchInput {
    const source = { ...(raw as Record<string, unknown>) };
    if (typeof source.limit === 'string' && /^\d{1,3}$/.test(source.limit))
      source.limit = Number(source.limit);
    return BaseRequest.read(source, (f) => {
      const q = f
        .text('q', SearchInput.Q_MAX * 2)
        .replace(/\s+/g, ' ')
        .trim();
      if (q.length === 0) f.reject('q', '질문을 넣어 주세요');
      else if (q.length > SearchInput.Q_MAX) f.reject('q', `${SearchInput.Q_MAX}자 이하여야 해요`);
      return new SearchInput(
        q,
        f.optionalInteger('limit', 1, SearchInput.LIMIT_MAX) ?? SearchInput.LIMIT_MAX,
      );
    });
  }
}

/** 방문자 검색의 곳: 기본 도메인의 공간 · 시도 제한의 열쇠(IP, 서버 메모리에서만 쓰고 저장하지 않는다) */
export class SearchPlace extends BaseRequest {
  private constructor(
    readonly spaceId: string | null,
    readonly ip: string,
  ) {
    super();
  }

  static from(req: HttpRequest): SearchPlace {
    return new SearchPlace(req.siteSpaceId ?? null, req.ip ?? '');
  }
}
