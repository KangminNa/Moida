import { BaseRequest } from '../base/base-request';

/**
 * 찾기 (2026-12-12, 사용자 "모든걸 모다에서 검색하고 정리"): GET api/find?q=&kind=, MCP find { q, kind? }.
 * q: 1~100자 (앞뒤 빈칸은 뺀다), kind: 한 종류만 (없으면 모두, 종류 이름은 등록한 모듈이 정한다)
 */
export class FindInput extends BaseRequest {
  static readonly QUERY_MAX = 100;
  /** 종류마다 돌려주는 수 */
  static readonly PER_KIND = 8;

  private constructor(
    readonly q: string,
    readonly kind: string | null,
  ) {
    super();
  }

  static from(raw: unknown): FindInput {
    return BaseRequest.read(raw, (f) => {
      const q = f.text('q', FindInput.QUERY_MAX).trim();
      if (q === '') f.reject('q', '찾을 글자를 적어 주세요');
      return new FindInput(q, f.optionalText('kind', 20)?.trim() || null);
    });
  }

  /** 종류마다 돌려줄 수 (모듈의 찾기가 LIMIT으로 쓴다) */
  get perKind(): number {
    return FindInput.PER_KIND;
  }

  /** 이 종류를 찾아야 하는가 (kind를 정하지 않았거나 그 종류) */
  wants(kind: string): boolean {
    return this.kind === null || this.kind === kind;
  }
}
