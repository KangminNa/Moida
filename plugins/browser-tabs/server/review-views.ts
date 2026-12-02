import type { IntegrationReviewRow, SuggestionRow } from './tables';

// MCP 3단계(2026-11-16)가 내보내는 모양: 검토(콘솔 · 검토자 MCP)와 되풀이 제안(콘솔)

/** 되풀이되는 일 제안 목록 (콘솔) */
/** 못 만든 제안을 다시 굳히기까지 (C4 못 만듦, 2026-11-28, repeats.ts가 함께 쓴다) */
export const RETRY_DAYS = 30;

export class SuggestionListView {
  constructor(
    private readonly rows: readonly Readonly<SuggestionRow>[],
    private readonly siteNames: ReadonlyMap<string, string>,
  ) {}

  toJSON() {
    return {
      suggestions: this.rows.map((r) => ({
        id: r.id,
        siteId: r.site_id,
        siteName: this.siteNames.get(r.site_id) ?? '',
        count: r.count,
        sample: r.sample,
        note: r.note,
        /** open · failed (못 만듦: 까닭 failReason, 다시 굳힐 수 있는 때 retryAt) */
        status: r.status,
        failReason: r.fail_reason,
        retryAt: r.failed_at
          ? new Date(r.failed_at.getTime() + RETRY_DAYS * 24 * 60 * 60 * 1000).toISOString()
          : null,
        version: r.version,
        lastSeenAt: r.last_seen_at.toISOString(),
      })),
    };
  }
}

/** 검토 하나 (콘솔): 버전 · 판정 · 의견 · 때 */
export function reviewJson(row: Readonly<IntegrationReviewRow> | null) {
  return row
    ? {
        seq: row.seq,
        verdict: row.verdict,
        notes: row.notes,
        createdAt: row.created_at.toISOString(),
      }
    : null;
}

/** site_review_get의 답 (검토자): 무엇을 검토하는지 */
export class ReviewMaterialView {
  constructor(
    private readonly material: {
      integrationId: string;
      name: string;
      title: string;
      description: string;
      mode: string;
      site: { name: string; origins: readonly string[] };
      seq: number;
      inputSchema: unknown;
      outputSchema: unknown;
      code: string;
      tests: unknown;
    },
  ) {}

  toJSON() {
    const m = this.material;
    return {
      integration_id: m.integrationId,
      name: m.name,
      title: m.title,
      description: m.description,
      mode: m.mode,
      site: m.site,
      seq: m.seq,
      input_schema: m.inputSchema,
      output_schema: m.outputSchema,
      code: m.code,
      tests: m.tests,
    };
  }
}

/** site_review의 답: 판정, 통과면 부를 켜기 승인 도구 (플러그인 API 0.24 능력 browser.integration.enable) */
export class ReviewSavedView {
  constructor(
    private readonly verdict: string,
    private readonly approval: { tool: string; integration_id: string; version: number } | null,
  ) {}

  toJSON() {
    return {
      verdict: this.verdict,
      ...(this.approval
        ? {
            next: 'approval의 integration_id · version으로 browser_integration_enable을 부르고 끝낸다',
            approval: this.approval,
          }
        : { next: '의견을 힌트로 다시 굳힌다 (끝낸다)' }),
    };
  }
}
