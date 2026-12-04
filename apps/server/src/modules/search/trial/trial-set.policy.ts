import type { ReadingRule } from '../query/query-reading.policy';
import type { RuleSet } from '../query/search.query';
import { Weights } from '../rule/weights';
import type { TrialRow } from '../search.tables';

/** 견주기의 더할 규칙 한 줄 (rules 표의 줄 모양) */
export interface TrialRuleLine {
  readonly kind: ReadingRule['kind'];
  readonly term: string;
  readonly value: Readonly<Record<string, unknown>>;
}

// 견주기의 후보 판 (docs/검색.md 13c): 지금 판(쓰는 규칙 · 가중치) + 견주기 한 줄 → 찾을 때 쓰는 한 벌.
// 더할 규칙은 id가 "trial:<견주기>:<차례>"인 규칙으로, 내릴 규칙은 빼고, 가중치는 후보 값(빠진 칸은 지금 판)으로.
// 도움 세기는 규칙 하나만 뺀 판(without)으로 다시 찾는다. 상태 없음
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳. 검색 흐름 · 견주기 · 도움 세기가 쓴다
export class TrialSet {
  static of(
    current: RuleSet,
    trial: Pick<TrialRow, 'id' | 'add_rules' | 'retire_rule_ids' | 'weights'>,
  ): RuleSet {
    const retire = new Set(trial.retire_rule_ids);
    const added = TrialSet.lines(trial.add_rules).map(
      (line, i): ReadingRule => ({
        id: `trial:${trial.id}:${i}`,
        version: 1,
        kind: line.kind,
        term: line.term,
        value: line.value,
      }),
    );
    const replaced = new Set(added.map((r) => `${r.kind}:${r.term}`));
    const kept = current.rules.filter(
      (r) => !retire.has(r.id ?? '') && !replaced.has(`${r.kind}:${r.term}`),
    );
    const weights =
      trial.weights === null
        ? current.weights
        : { ...current.weights, ...Weights.clean(trial.weights as Record<string, unknown>) };
    return {
      rules: [...kept, ...added],
      weights,
      weightsSeq: current.weightsSeq,
      trialId: trial.id,
    };
  }

  /** 규칙 하나를 뺀 판 (도움 세기) */
  static without(current: RuleSet, ruleId: string): RuleSet {
    return { ...current, rules: current.rules.filter((r) => r.id !== ruleId) };
  }

  /** 저장한 더할 규칙 (jsonb) → 줄들 */
  static lines(raw: unknown): TrialRuleLine[] {
    return Array.isArray(raw) ? (raw as TrialRuleLine[]) : [];
  }
}
