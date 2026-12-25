import { PlanQuestionReader } from './plan-question';
import { PlanScore } from './plan-score';
import type { TargetKind } from './targets';

// context 계획 C3a 관계로 넓히기 (docs/세션.md 10장). 서버의 session_plan과 C0 조사(plan-survey)가 같은 식을 쓴다.
//   퍼짐(t)   = β · max_{씨앗 s → t} 무게(관계) · 세기 · 기본(s)      β = 0.3, 한 걸음만, 합이 아니라 max
//   새점수(t) = 기본(t) + 퍼짐(t) − 2 · [t가 쓴 드문 대상을 나중 회차가 다시 씀]
// 관계는 표에 두지 않고 읽을 때 찾는다. 찾는 곳은 서버(SessionEdgeQuery, SQL)와 조사(메모리) 둘이고 무게는 여기 한 곳

/** 회차 사이의 관계 종류 */
export type EdgeKind = 'parent' | 'later' | 'chat' | 'read' | 'target' | 'ask';

/** 씨앗 회차에서 다른 회차로 가는 관계 하나 (열쇠는 부르는 쪽이 정한다: 회차 id 등) */
export interface SpreadEdge {
  from: string;
  to: string;
  kind: EdgeKind;
  /** 관계의 세기: 드문 대상 · 질문 겹침은 0~1, 함께 읽힘은 대화 수(2까지), 나머지는 1 */
  strength: number;
  /** 사람이 읽는 까닭 ("file:a.ts", "배포 · 캐시") */
  label: string;
}

/** 닿은 회차가 받은 퍼짐 */
export interface Spread {
  add: number;
  from: string;
  kind: EdgeKind;
  label: string;
}

// biome-ignore lint/complexity/noStaticOnlyClass: 서버 · CLI가 함께 쓰는 관계 무게 한 곳
export class PlanSpread {
  static readonly BETA = 0.3;
  /** 나중 회차가 같은 드문 대상을 다시 쓴 회차의 감점 */
  static readonly STALE = 2;
  /** 기본 점수 위 몇 개에서 퍼뜨리나 */
  static readonly SEEDS = 60;
  /** 드문 대상 · 낱말: 그것을 가진 세션이 이만큼 이하 */
  static readonly DF_MAX = 50;
  /** 질문 윤곽이 이어지려면 겹쳐야 하는 낱말 수 */
  static readonly ASK_MIN = 2;
  /** 회차 하나의 낱말 (turns.terms) */
  static readonly TERMS = 16;
  static readonly WEIGHT: Readonly<Record<EdgeKind, number>> = {
    parent: 1,
    later: 1,
    chat: 0.8,
    read: 0.6,
    target: 1,
    ask: 0.4,
  };
  private static readonly NAME: Readonly<Record<EdgeKind, string>> = {
    parent: '부모·자식 세션',
    later: '나중에 고침',
    chat: '같은 대화',
    read: '함께 읽힘',
    target: '같은 대상',
    ask: '비슷한 질문',
  };

  /** 회차 질문의 낱말: 질문 읽기와 같은 규칙, 소문자, 40자까지, 16개 */
  static termsOf(ask: string | null): string[] {
    if (!ask) return [];
    const out = PlanQuestionReader.words(ask)
      .map((w) => w.toLowerCase())
      .filter((w) => w.length <= 40 && !/^\d+$/.test(w));
    return [...new Set(out)].slice(0, PlanSpread.TERMS);
  }

  /** 닿는 회차마다 가장 큰 퍼짐. 자기 자신으로 가는 관계 · 점수 없는 씨앗은 건너뛴다 */
  static spread(
    base: ReadonlyMap<string, number>,
    edges: readonly SpreadEdge[],
  ): Map<string, Spread> {
    const out = new Map<string, Spread>();
    for (const e of edges) {
      if (e.from === e.to) continue;
      const seed = base.get(e.from) ?? 0;
      if (seed <= 0 || e.strength <= 0) continue;
      const add = PlanSpread.BETA * PlanSpread.WEIGHT[e.kind] * e.strength * seed;
      const had = out.get(e.to);
      if (!had || add > had.add) out.set(e.to, { add, from: e.from, kind: e.kind, label: e.label });
    }
    return out;
  }

  /** 드문 대상들의 세기: Σ 종류 무게 × IDF, 1까지 */
  static targetStrength(
    shared: readonly { kind: TargetKind; df: number }[],
    sessions: number,
  ): number {
    const sum = shared.reduce(
      (s, t) => s + PlanScore.weightOf(t.kind) * PlanScore.idf(sessions, t.df),
      0,
    );
    return Math.min(1, sum);
  }

  /**
   * 질문 윤곽의 겹침: 씨앗 세션의 드문 낱말 IDF 합 가운데 함께 가진 낱말의 몫 (0~1).
   * 겹친 낱말이 ASK_MIN보다 적으면 0
   */
  static overlap(seedIdf: ReadonlyMap<string, number>, shared: readonly string[]): number {
    const common = [...new Set(shared)].filter((w) => seedIdf.has(w));
    if (common.length < PlanSpread.ASK_MIN) return 0;
    const all = [...seedIdf.values()].reduce((s, v) => s + v, 0);
    if (all <= 0) return 0;
    return Math.min(1, common.reduce((s, w) => s + (seedIdf.get(w) ?? 0), 0) / all);
  }

  /**
   * 질문 윤곽에 쓰는 드문 낱말: 두 세션 이상이 가졌고, 세션의 1/5 · DF_MAX 이하
   * (적은 세션에서는 "파일" · "고쳐" 같은 흔한 말이 모두 드물어 보이지 않게)
   */
  static rareWord(df: number, sessions: number): boolean {
    return df >= 2 && df <= PlanSpread.rareMax(sessions);
  }

  /** 드문 낱말을 가질 수 있는 세션 수의 위 */
  static rareMax(sessions: number): number {
    return Math.min(PlanSpread.DF_MAX, Math.max(2, Math.floor(sessions / 5)));
  }

  /** 점수의 까닭 한 줄: "같은 대화 +1.2", "같은 대상 file:a.ts +0.9" */
  static why(s: Spread): string {
    const detail = s.kind === 'target' || s.kind === 'ask' ? ` ${s.label}` : '';
    return `${PlanSpread.NAME[s.kind]}${detail} +${s.add.toFixed(1)}`;
  }

  static staleWhy(label: string): string {
    return `나중에 바뀜 ${label} −${PlanSpread.STALE}`;
  }
}
