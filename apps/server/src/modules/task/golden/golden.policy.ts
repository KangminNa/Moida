import { ChatReview } from '../chat/chat-review.policy';

/** 돌린 일 한 줄 (request_id golden:<과제>:<묶음>:<k>)과 그 채점 */
export type GoldenRunRow = {
  request_id: string;
  status: string;
  review_status: string | null;
  review_result: unknown;
  created_at: Date;
};

/** 묶음 하나의 결과: 과제마다 k번 가운데 통과 수 */
export type GoldenBatch = {
  batch: string;
  at: string;
  goldens: { id: string; runs: number; passed: number; scored: number }[];
};

// 골든 과제의 규칙 (Moda 2 S4a, docs/운영.md 6장): 묶음 하나 = 내리지 않은 고른 과제마다 같은 지시로 K번. 채점은 검토 에이전트의
// 판정(틀 result-review, 과제의 완료 조건)이 pass인가. pass^k = k번 모두 통과한 과제의 몫. 상태 없음.
// 묶음은 매주 한 번(대화의 회차가 끝날 때 그 주의 묶음이 없으면) 또는 관리자가 "지금 돌리기"로 연다
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 규칙 한 곳. 골든 과제의 서비스 · 읽기 · 핸들러가 쓴다
export class GoldenRuns {
  static readonly K = 2;
  /** 내리지 않은 과제(후보 + 고른 것)의 상한 */
  static readonly LIVE_MAX = 30;
  /** 한 번의 후보 고르기에서 올릴 과제의 상한. 고른 과제의 상한은 유형마다다 (GoldenKinds.ACTIVE_PER_KIND) */
  static readonly PICK_MAX = 6;
  static readonly PREFIX = 'golden:';
  static readonly PICK_PREFIX = 'golden-pick:';
  static readonly REVIEW = ':review';
  /** 배우기(-5) · 스킬 점검(-6)보다 뒤 */
  static readonly PRIORITY = -8;
  static readonly CANDIDATE_DAYS = 30;
  static readonly CANDIDATES_MAX = 20;
  /** 후보 고르기를 여는 후보 수 */
  static readonly PICK_MIN = 3;
  static readonly BATCHES_MAX = 6;
  private static readonly DAY_MS = 86_400_000;

  /** ISO 주 (YYYY-Www, UTC) */
  static week(now: Date): string {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const day = d.getUTCDay() || 7;
    d.setUTCDate(d.getUTCDate() + 4 - day);
    const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1);
    const week = Math.ceil(((d.getTime() - yearStart) / GoldenRuns.DAY_MS + 1) / 7);
    return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
  }

  /** 매주 묶음의 이름 */
  static weekly(now: Date): string {
    return `weekly-${GoldenRuns.week(now)}`;
  }

  /** 관리자가 연 묶음의 이름 (분 단위) */
  static manual(now: Date): string {
    return `manual-${now.toISOString().slice(0, 16).replace(/[-:]/g, '')}`;
  }

  static runId(goldenId: string, batch: string, k: number): string {
    return `${GoldenRuns.PREFIX}${goldenId}:${batch}:${k}`;
  }

  static reviewId(runRequestId: string): string {
    return `${runRequestId}${GoldenRuns.REVIEW}`;
  }

  /** 그 주의 후보 고르기 일 */
  static pickId(spaceId: string, now: Date): string {
    return `${GoldenRuns.PICK_PREFIX}${spaceId}:${GoldenRuns.week(now)}`;
  }

  /** 돌린 일들을 묶음으로 (최근 묶음부터) */
  static batches(rows: readonly GoldenRunRow[]): GoldenBatch[] {
    const byBatch = new Map<string, GoldenBatch>();
    for (const row of rows) {
      const parts = row.request_id.slice(GoldenRuns.PREFIX.length).split(':');
      const [id, batch] = parts;
      if (!id || !batch) continue;
      const b = byBatch.get(batch) ?? { batch, at: row.created_at.toISOString(), goldens: [] };
      if (row.created_at.toISOString() < b.at) b.at = row.created_at.toISOString();
      let g = b.goldens.find((x) => x.id === id);
      if (!g) {
        g = { id, runs: 0, passed: 0, scored: 0 };
        b.goldens.push(g);
      }
      g.runs += 1;
      if (row.review_status === 'done') {
        g.scored += 1;
        if (GoldenRuns.passed(row.review_result)) g.passed += 1;
      }
      byBatch.set(batch, b);
    }
    return [...byBatch.values()]
      .sort((a, b) => (a.at < b.at ? 1 : -1))
      .slice(0, GoldenRuns.BATCHES_MAX);
  }

  /**
   * 묶음의 pass^k (%): 채점이 다 끝난 과제 가운데 k번 모두 통과한 몫. 끝난 과제가 없으면 null.
   * ids를 주면 그 과제들만 센다 (유형별 성적, P6)
   */
  static passK(batch: GoldenBatch, ids?: ReadonlySet<string>): number | null {
    const scored = batch.goldens.filter(
      (g) => g.scored === g.runs && g.runs > 0 && (!ids || ids.has(g.id)),
    );
    if (scored.length === 0) return null;
    const all = scored.filter((g) => g.passed === g.runs).length;
    return Math.round((all / scored.length) * 100);
  }

  /** 채점(검토 판정 JSON)이 통과인가 */
  static passed(result: unknown): boolean {
    const text = (result as { text?: unknown } | null)?.text;
    return typeof text === 'string' && ChatReview.parse(text).verdict === ChatReview.PASS;
  }
}
