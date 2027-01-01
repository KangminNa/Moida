// 연결 찾기의 읽기 모양 (docs/MCP.md 13장). 웹이 `import type`으로 가져온다.
// title · does는 레지스트리에서 온 바깥 자료일 수 있다: 글로만 보인다

/** MCP로 붙이는 길 하나. from · id를 그대로 POST /api/services에 보낸다 */
export interface ConnectWay {
  readonly from: 'preset' | 'list' | 'address';
  readonly id: string;
  readonly title: string;
  readonly does: string;
  /** 게시자: 확인된 도메인이나 GitHub 계정 */
  readonly publisher: string;
  readonly host: string;
  readonly official: boolean;
  /** oauth(로그인) · key(키) · open(그대로) · null(더할 때 확인) */
  readonly login: 'oauth' | 'key' | 'open' | null;
  /** 더한 뒤 사람이 할 일 (추천 목록) */
  readonly setup: string | null;
  readonly added: boolean;
}

export class ConnectFoundView {
  constructor(
    private readonly found: {
      readonly query: string;
      readonly title: string | null;
      readonly official: ConnectWay | null;
      readonly others: readonly ConnectWay[];
      readonly site: string | null;
      readonly syncedAt: Date | null;
    },
  ) {}

  toJSON() {
    const { query, title, official, others, site, syncedAt } = this.found;
    return {
      query,
      /** 아는 서비스면 그 이름 */
      title,
      /** 회사가 직접 만든 MCP. 없으면 null */
      official,
      /** 다른 사람이 만든 MCP (10개까지) */
      others,
      /** 사이트로 쓸 주소. 모르면 null */
      site,
      /** 레지스트리의 사본을 끝까지 받은 마지막 때. 아직이면 null */
      syncedAt: syncedAt?.toISOString() ?? null,
    };
  }
}
