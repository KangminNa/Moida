/** 아는 서비스 하나 (docs/MCP.md 13.9) */
export interface KnownService {
  readonly key: string;
  readonly title: string;
  readonly domains: readonly string[];
  /** 둘러보기의 분류. 회사가 직접 만든 MCP가 없으면 null이고 둘러보기에 나오지 않는다 */
  readonly kind: string | null;
  readonly does: string;
  /** 이미 더한 MCP가 이 서비스의 도메인에 있다 */
  readonly added: boolean;
}

export class KnownServicesView {
  constructor(
    private readonly kinds: readonly { readonly key: string; readonly title: string }[],
    private readonly services: readonly KnownService[],
  ) {}

  toJSON() {
    return { kinds: this.kinds, services: this.services };
  }
}
