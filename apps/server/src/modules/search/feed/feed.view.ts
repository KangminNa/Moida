import type { FeedRow } from '../search.tables';

// API 수집의 응답 모양 (docs/검색.md 13f). 서비스 키는 있는지만 (원칙 8)

/** API 수집 하나 (관리자) */
export class FeedView {
  constructor(
    private readonly row: Readonly<
      Pick<
        FeedRow,
        | 'id'
        | 'topic_id'
        | 'name'
        | 'url'
        | 'key_ciphertext'
        | 'items_path'
        | 'fields'
        | 'kind'
        | 'source_name'
        | 'license'
        | 'status'
        | 'last_run_at'
        | 'last_cards'
        | 'last_error'
        | 'version'
        | 'created_at'
      >
    >,
    private readonly topic: { category: string; region: string } | null,
  ) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      topicId: r.topic_id,
      category: this.topic?.category ?? null,
      region: this.topic?.region ?? null,
      name: r.name,
      url: r.url,
      hasKey: r.key_ciphertext !== null,
      itemsPath: r.items_path,
      fields: r.fields as Record<string, string>,
      kind: r.kind,
      sourceName: r.source_name,
      license: r.license,
      status: r.status,
      lastRunAt: r.last_run_at?.toISOString() ?? null,
      lastCards: r.last_cards,
      lastError: r.last_error,
      version: r.version,
      createdAt: r.created_at.toISOString(),
    };
  }
}

/** API 수집 목록 */
export class FeedListView {
  constructor(private readonly items: readonly FeedView[]) {}

  toJSON() {
    return { items: this.items.map((i) => i.toJSON()) };
  }
}

/** 한 번 돌린 결과: 넣은 카드 · 같은 내용이라 건너뛴 것 · 칸이 맞지 않아 못 넣은 것 */
export class FeedRunView {
  constructor(
    private readonly feed: FeedView,
    private readonly result: { saved: number; duplicate: number; skipped: number; error: string },
  ) {}

  toJSON() {
    return { feed: this.feed.toJSON(), ...this.result };
  }
}
