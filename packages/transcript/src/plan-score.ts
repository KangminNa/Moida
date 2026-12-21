import type { TargetKind } from './targets';
import type { TurnStateKind } from './turns';

// context 계획의 ③ 점수 (C2, docs/세션.md 10장). 서버의 session_plan과 C0 조사(plan-survey)가 같은 식을 쓴다.
//   점수 = Σ 대상 (같은 열쇠 5 · 질문 낱말이 열쇠에 들면 3) × 종류 무게 × IDF
//        + Σ log(1 + 낱말 나온 수) + 최근 2·½^(일/14) + 같은 cwd 2 + 해결된 회차 1
//   IDF = ln(1 + N/df) / ln(1 + N): N은 회차가 있는 세션 수, df는 그 대상을 쓴 세션 수 (흔한 대상일수록 0에 가깝다)

/** 회차 하나에서 맞은 대상 */
export interface ScoreTarget {
  kind: TargetKind;
  key: string;
  /** 그 대상을 쓴 세션 수 */
  df: number;
  /** 질문의 대상과 같은 열쇠(true) · 질문 낱말이 열쇠에 든 것(false) */
  exact: boolean;
  /** 대상의 무게 (사전으로 더한 대상은 PlanLearn.WEIGHT, C3c). 없으면 1 */
  weight?: number;
}

/** 회차 하나의 사실 (표에서 읽은 것 · 메모리에서 센 것) */
export interface ScoreFacts {
  targets: readonly ScoreTarget[];
  /** 낱말마다 회차 안에서 나온 수 */
  terms: Readonly<Record<string, number>>;
  /** 회차가 끝난 때 (ms), 모르면 null */
  endAt: number | null;
  sameCwd: boolean;
  state: TurnStateKind | null;
}

export interface Scored {
  score: number;
  /** 사람이 읽는 까닭: "file:a.ts ×0.8", "낱말 3", "최근", "같은 cwd", "해결됨" */
  why: string[];
}

const DAY = 86_400_000;

// biome-ignore lint/complexity/noStaticOnlyClass: 서버 · CLI가 함께 쓰는 점수 한 곳
export class PlanScore {
  /** 위 몇 개 · 세션마다 몇 개 (C0 그대로) */
  static readonly TOP = 20;
  static readonly PER_SESSION = 3;
  /** command는 거의 모든 세션에 있어 무게를 낮춘다 (C0) */
  static readonly COMMAND_WEIGHT = 0.3;
  private static readonly HALF_LIFE_DAYS = 14;

  static weightOf(kind: TargetKind): number {
    return kind === 'command' ? PlanScore.COMMAND_WEIGHT : 1;
  }

  /** 드문 대상일수록 1에 가깝다. 세션이 하나뿐이면 1 */
  static idf(sessions: number, df: number): number {
    if (sessions <= 1 || df <= 0) return 1;
    return Math.min(1, Math.log(1 + sessions / df) / Math.log(1 + sessions));
  }

  static of(facts: ScoreFacts, sessions: number, now: number): Scored {
    const why: string[] = [];
    let score = 0;
    for (const t of facts.targets) {
      const w = PlanScore.weightOf(t.kind) * PlanScore.idf(sessions, t.df) * (t.weight ?? 1);
      score += (t.exact ? 5 : 3) * w;
      why.push(`${t.kind}:${t.key} ×${w.toFixed(1)}`);
    }
    const hits = Object.values(facts.terms).reduce((s, n) => s + n, 0);
    score += Object.values(facts.terms).reduce((s, n) => s + Math.log(1 + n), 0);
    if (hits > 0) why.push(`낱말 ${hits}`);
    const age = facts.endAt === null ? 365 : Math.max(0, (now - facts.endAt) / DAY);
    const recent = 2 * 0.5 ** (age / PlanScore.HALF_LIFE_DAYS);
    score += recent;
    if (recent >= 1) why.push('최근');
    if (facts.sameCwd) {
      score += 2;
      why.push('같은 cwd');
    }
    if (facts.state === 'resolved') {
      score += 1;
      why.push('해결됨');
    }
    return { score, why };
  }

  /** 점수 순으로 위 TOP개, 세션마다 PER_SESSION개까지. 잘린 수도 */
  static cap<T extends { sessionKey: string; score: number }>(
    all: readonly T[],
    top = PlanScore.TOP,
    perSession = PlanScore.PER_SESSION,
  ): { picks: T[]; more: number } {
    const sorted = [...all].sort((a, b) => b.score - a.score);
    const per = new Map<string, number>();
    const picks: T[] = [];
    for (const p of sorted) {
      const n = per.get(p.sessionKey) ?? 0;
      if (n >= perSession || picks.length >= top) continue;
      per.set(p.sessionKey, n + 1);
      picks.push(p);
    }
    return { picks, more: sorted.length - picks.length };
  }
}
