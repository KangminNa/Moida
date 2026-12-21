import { type Lexeme, type PairCount, PlanLearn } from './plan-learn';
import type { PlanQuestion } from './plan-question';
import { PlanSpread } from './plan-spread';
import { type PlanSession, PlanSurvey } from './plan-survey';

/** 질문 하나의 사전: 더한 짝과, 정답 가운데 고르지 못했는데 사전 대상으로 닿는 세션 (C3c) */
export interface SurveyLexed {
  lexicon: Lexeme[];
  /** 놓친 정답 가운데 사전 대상이 든 회차가 있는 것 */
  reached: string[];
}

// C0 조사에서 서버와 같은 말 → 대상 사전(PlanLearn)을 메모리로 (C3c, docs/세션.md 10장).
// 이 컴퓨터의 모든 회차에서 질문 낱말 × 회차 대상을 세고, 놓친 정답에 사전이 닿는지 본다 (읽힌 회차는 조사에 없다: read 0)
export class SurveyLexicon {
  private readonly pairs = new Map<string, PairCount & { seen: Set<string> }>();
  private readonly words = new Map<string, number>();
  private readonly targets = new Map<string, number>();
  private turns = 0;

  constructor(private readonly sessions: readonly PlanSession[]) {
    for (const s of sessions) {
      s.turns.forEach((turn, i) => {
        this.turns++;
        const terms = s.terms[i] ?? [];
        const keys = [
          ...new Set(
            turn.targets.filter((t) => t.kind !== 'command').map((t) => `${t.kind}:${t.key}`),
          ),
        ];
        for (const k of keys) this.targets.set(k, (this.targets.get(k) ?? 0) + 1);
        for (const w of terms) {
          this.words.set(w, (this.words.get(w) ?? 0) + 1);
          for (const k of keys) {
            const id = `${w}\u0000${k}`;
            const p = this.pairs.get(id) ?? {
              word: w,
              target: k,
              both: 0,
              sessions: 0,
              word_turns: 0,
              target_turns: 0,
              read: 0,
              seen: new Set<string>(),
            };
            p.both++;
            p.seen.add(s.key);
            this.pairs.set(id, p);
          }
        }
      });
    }
  }

  of(q: PlanQuestion, missed: readonly string[]): SurveyLexed {
    const words = new Set(PlanSpread.termsOf(q.text));
    const known = new Set(q.targets.map((t) => `${t.kind}:${t.key.toLowerCase()}`));
    const pairs: PairCount[] = [];
    for (const p of this.pairs.values()) {
      if (!words.has(p.word) || known.has(p.target)) continue;
      pairs.push({
        word: p.word,
        target: p.target,
        both: p.both,
        sessions: p.seen.size,
        word_turns: this.words.get(p.word) ?? 0,
        target_turns: this.targets.get(p.target) ?? 0,
        read: 0,
      });
    }
    const lexicon = PlanLearn.lexicon(pairs, this.turns);
    const want = new Set(lexicon.map((l) => l.target));
    const reached = missed.filter((e) =>
      this.sessions.some(
        (s) =>
          PlanSurvey.is(s, e) &&
          s.turns.some((t) => t.targets.some((x) => want.has(`${x.kind}:${x.key}`))),
      ),
    );
    return { lexicon, reached };
  }
}
