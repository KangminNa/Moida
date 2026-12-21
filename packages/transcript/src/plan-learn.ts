// context 계획의 배우기 (C3c, docs/세션.md 10장). 서버가 기록(plans · uses)에서 읽을 때 센 수를 받아
// ① 칸마다 읽힌 비율로 묶음의 몫을 고치고 ② 말 → 대상의 함께 나옴으로 다른 이름을 찾는다. 표에 두지 않는다.
import { type PackSection, PlanPack } from './plan-pack';

/** 칸 하나의 셈: 묶음에 넣은 회차 · 그 뒤 같은 일에서 읽힌 회차 */
export interface SectionCount {
  placed: number;
  read: number;
  /** 넣었는데 사람이 뺀 회차 (C4a): 한 번 더 넣고 안 읽힌 것으로 친다 */
  dropped?: number;
}

/** 말 하나와 대상 하나가 함께 나온 셈 (회차 수) */
export interface PairCount {
  word: string;
  target: string;
  /** 둘이 함께 나온 회차 */
  both: number;
  /** 둘이 함께 나온 세션 */
  sessions: number;
  /** 그 말이 나온 회차 */
  word_turns: number;
  /** 그 대상이 나온 회차 */
  target_turns: number;
  /** 계획 뒤에 읽힌 회차에서 온 짝 (2배로 친다) */
  read: number;
  /** 사람이 뺀 회차에서 온 짝 (C4a): 함께 나온 수의 절반을 넘으면 사전에 두지 않는다 */
  dropped?: number;
}

export interface Lexeme {
  word: string;
  target: string;
  lift: number;
  both: number;
}

// biome-ignore lint/complexity/noStaticOnlyClass: 서버 · CLI가 함께 쓰는 배우기 한 곳
export class PlanLearn {
  /** 넣은 수가 모두 이만큼은 되어야 몫을 고친다 */
  static readonly MIN_PLACED = 40;
  /** 기본 몫에서 벗어나는 폭 */
  static readonly LOW = 0.5;
  static readonly HIGH = 2;
  /** 사전: 함께 나온 회차 · 세션 · lift의 아래, 낱말마다 · 모두 */
  static readonly PAIR_MIN = 3;
  static readonly PAIR_SESSIONS = 2;
  static readonly LIFT_MIN = 3;
  static readonly PER_WORD = 3;
  static readonly MAX = 5;
  /** 사전으로 더한 대상의 무게 (사람이 쓴 대상은 1) */
  static readonly WEIGHT = 0.5;

  /** 읽힌 비율 (평활: 넣은 것이 없으면 1/2). 사람이 뺀 회차는 넣은 수에 한 번 더 (C4a) */
  static rate(c: SectionCount): number {
    return (c.read + 1) / (c.placed + (c.dropped ?? 0) + 2);
  }

  /** 배운 몫: 표본이 모자라면 기본 그대로. 칸마다 기본 × (비율 / 평균 비율)을 0.5~2배로 묶고 합을 1로 */
  static shares(counts: Readonly<Record<PackSection, SectionCount>>): {
    shares: Record<PackSection, number>;
    learned: boolean;
  } {
    const base = { ...PlanPack.SHARE };
    const total = PlanPack.ORDER.reduce((n, s) => n + counts[s].placed, 0);
    if (total < PlanLearn.MIN_PLACED) return { shares: base, learned: false };
    const rates = PlanPack.ORDER.map((s) => PlanLearn.rate(counts[s]));
    const mean = rates.reduce((a, b) => a + b, 0) / rates.length;
    const raw = PlanPack.ORDER.map((s, i) => {
      const k = Math.min(PlanLearn.HIGH, Math.max(PlanLearn.LOW, (rates[i] as number) / mean));
      return base[s] * k;
    });
    const sum = raw.reduce((a, b) => a + b, 0);
    const shares = { ...base };
    PlanPack.ORDER.forEach((s, i) => {
      shares[s] = Math.round(((raw[i] as number) / sum) * 1000) / 1000;
    });
    return { shares, learned: true };
  }

  /** lift = P(대상 | 말) / P(대상). 읽힌 짝은 2배 */
  static lift(p: PairCount, turns: number): number {
    if (p.word_turns === 0 || p.target_turns === 0 || turns === 0) return 0;
    const both = p.both + p.read;
    return both / p.word_turns / (p.target_turns / turns);
  }

  /** 사전: 조건을 넘는 짝을 lift 차례로, 낱말마다 3 · 모두 max(계획은 5). 사람이 많이 뺀 짝은 뺀다 (C4a) */
  static lexicon(pairs: readonly PairCount[], turns: number, max = PlanLearn.MAX): Lexeme[] {
    const ok = pairs
      .filter((p) => p.both >= PlanLearn.PAIR_MIN && p.sessions >= PlanLearn.PAIR_SESSIONS)
      .filter((p) => (p.dropped ?? 0) * 2 <= p.both)
      .map((p) => ({
        word: p.word,
        target: p.target,
        lift: PlanLearn.lift(p, turns),
        both: p.both,
      }))
      .filter((l) => l.lift >= PlanLearn.LIFT_MIN)
      .sort((a, b) => b.lift - a.lift || b.both - a.both || a.target.localeCompare(b.target));
    const per = new Map<string, number>();
    const out: Lexeme[] = [];
    const seen = new Set<string>();
    for (const l of ok) {
      if (out.length >= max) break;
      if ((per.get(l.word) ?? 0) >= PlanLearn.PER_WORD || seen.has(l.target)) continue;
      per.set(l.word, (per.get(l.word) ?? 0) + 1);
      seen.add(l.target);
      out.push({ ...l, lift: Math.round(l.lift * 10) / 10 });
    }
    return out;
  }

  /** 고른 회차의 까닭 */
  static why(l: Lexeme): string {
    return `사전: ${l.word} → ${l.target}`;
  }
}
