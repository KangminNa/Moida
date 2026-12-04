import { createHash } from 'node:crypto';
import { SearchMetrics } from './search-metrics.policy';

/** 견주기에서 질문 하나의 결과 (지금 판 · 후보 판) */
export interface BenchLine {
  readonly q: string;
  /** 골든 질문이면 그 id */
  readonly goldenId: string | null;
  readonly now: { ndcg: number | null; recall: number | null; bad: number; size: number };
  readonly new: { ndcg: number | null; recall: number | null; bad: number; size: number };
  /** 후보 판의 위 10장 가운데 판정 없는 카드 수 */
  readonly unjudged: number;
}

/** 시범 동안 쪽마다 센 신호 */
export interface ArmSignals {
  readonly searches: number;
  readonly empty: number;
  /** 출처를 하나라도 누른 검색 수 */
  readonly clicked: number;
}

// 견주기의 규칙 (docs/검색.md 6장 ③ ④ ⑤ · 13c). 상태 없음.
// ③ 견주기: 나빠진 질문이 0개, 평균 nDCG 같거나 위, 빈 결과 비율 같거나 아래면 시범으로 (아니면 lost).
// ④ 시범: 질문 열쇠 해시의 SHARE%가 후보 판으로 찾는다. 같은 질문은 시범 동안 늘 같은 판이라 글 캐시가 갈라지지 않는다.
//    양쪽에 검색이 MIN_SEARCHES번 모이거나 DAYS_MAX일이 지나면 끝: 시범 쪽의 빈 결과 비율이 같거나 낮고
//    출처 누름 비율이 지금 쪽의 CLICK_FLOOR% 이상이면 won. 날이 다 되도록 모이지 않으면 "신호 부족"으로 won (관리자가 본다)
// ⑤ 반영은 관리자 (원칙 3 · 7). 관리자가 쓴 견주기는 견주기 뒤 시범을 건너뛸 수 있다 (skip_pilot)
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳. 견주기 서비스 · 검색 흐름이 쓴다
export class TrialRules {
  static readonly SHARE = 20;
  static readonly MIN_SEARCHES = 30;
  static readonly DAYS_MAX = 14;
  static readonly CLICK_FLOOR = 90;
  /** 견주기에 쓰는 판정한 질문의 상한 */
  static readonly JUDGED_MAX = 100;
  private static readonly DAY_MS = 86_400_000;

  /** 이 질문 열쇠가 시범 몫인가 (같은 열쇠는 늘 같은 쪽) */
  static inPilot(key: string): boolean {
    const head = createHash('sha256').update(key).digest().readUInt16BE(0);
    return head % 100 < TrialRules.SHARE;
  }

  /** 견주기의 줄들 → 요약 · 나빠진 질문 · 시범을 열 수 있나 */
  static compare(lines: readonly BenchLine[]): {
    now: { ndcg: number | null; recall: number | null; empty: number };
    new: { ndcg: number | null; recall: number | null; empty: number };
    worse: string[];
    unjudged: number;
    passed: boolean;
  } {
    const side = (pick: (l: BenchLine) => BenchLine['now']) => ({
      ndcg: SearchMetrics.mean(lines.map((l) => pick(l).ndcg)),
      recall: SearchMetrics.mean(lines.map((l) => pick(l).recall)),
      empty: SearchMetrics.rate(lines.filter((l) => pick(l).size === 0).length, lines.length),
    });
    const now = side((l) => l.now);
    const next = side((l) => l.new);
    const worse = lines.filter((l) => TrialRules.worse(l)).map((l) => l.q);
    const ndcgOk = (next.ndcg ?? 0) >= (now.ndcg ?? 0);
    return {
      now,
      new: next,
      worse,
      unjudged: lines.reduce((sum, l) => sum + l.unjudged, 0),
      passed: lines.length > 0 && worse.length === 0 && ndcgOk && next.empty <= now.empty,
    };
  }

  /** 질문 하나가 나빠졌나: nDCG가 WORSE 넘게 떨어짐 · 골든의 꼭 나올 카드가 빠짐 · 나오면 안 될 카드가 들어옴 */
  static worse(line: BenchLine): boolean {
    const { now, new: next } = line;
    if (now.ndcg !== null && (next.ndcg ?? 0) < now.ndcg - SearchMetrics.WORSE) return true;
    if (now.recall !== null && (next.recall ?? 0) < now.recall) return true;
    return next.bad > now.bad;
  }

  /** 시범이 끝났나 */
  static pilotOver(now: ArmSignals, pilot: ArmSignals, startedAt: Date, at: Date): boolean {
    const enough =
      now.searches >= TrialRules.MIN_SEARCHES && pilot.searches >= TrialRules.MIN_SEARCHES;
    return enough || at.getTime() - startedAt.getTime() >= TrialRules.DAYS_MAX * TrialRules.DAY_MS;
  }

  /** 끝난 시범의 판정: won · lost, 모이지 않았으면 thin(won으로 올리고 관리자가 본다) */
  static pilotVerdict(now: ArmSignals, pilot: ArmSignals): 'won' | 'lost' | 'thin' {
    if (now.searches < TrialRules.MIN_SEARCHES || pilot.searches < TrialRules.MIN_SEARCHES)
      return 'thin';
    const emptyOk =
      SearchMetrics.rate(pilot.empty, pilot.searches) <=
      SearchMetrics.rate(now.empty, now.searches);
    const clickNow = SearchMetrics.rate(now.clicked, now.searches);
    const clickPilot = SearchMetrics.rate(pilot.clicked, pilot.searches);
    const clickOk = clickPilot * 100 >= clickNow * TrialRules.CLICK_FLOOR;
    return emptyOk && clickOk ? 'won' : 'lost';
  }
}
