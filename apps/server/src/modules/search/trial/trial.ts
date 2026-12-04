import {
  BaseEntity,
  Conflict,
  DomainEvent,
  RuleViolation,
  TableEntity,
  ValueList,
} from '../../platform';
import { RuleValues } from '../rule/rule-value.policy';
import { Weights } from '../rule/weights';
import { RULE_KIND, type TrialCreatedBy, type TrialNew, type TrialRow } from '../search.tables';
import { TrialView } from './trial.view';
import { type ArmSignals, TrialRules } from './trial-rules.policy';
import { type TrialRuleLine, TrialSet } from './trial-set.policy';

// 견주기 한 줄 (search.trials, docs/검색.md 6장 ③ ④ ⑤ · 13c): 규칙 · 가중치 후보 한 벌.
// comparing → (견주기 통과) piloting → (시범 통과) won → (관리자) adopted. 떨어지면 lost, 관리자가 버리면 dropped.
// 관리자가 쓴 견주기는 skip_pilot이면 견주기 뒤 바로 won (나빠진 질문 목록은 보고 반영한다).
// 후보 규칙은 rules에 넣지 않고 여기에만 두다가 반영할 때 rules에 active로 넣는다 (TrialService.adopt)
export class Trial extends TableEntity<TrialRow, TrialNew> {
  static readonly WON = 'search.trial.won';
  static readonly LINES_MAX = 20;

  static open(
    fields: {
      spaceId: string;
      addRules: readonly { kind: string; term: string; value: Readonly<Record<string, unknown>> }[];
      retireRuleIds: readonly string[];
      weights: Readonly<Record<string, unknown>> | null;
      why: string;
      skipPilot: boolean;
      createdBy: TrialCreatedBy;
      taskId: string | null;
    },
    now: Date,
  ): Trial {
    if (fields.addRules.length > Trial.LINES_MAX || fields.retireRuleIds.length > Trial.LINES_MAX)
      throw new RuleViolation(`더할 규칙 · 내릴 규칙은 ${Trial.LINES_MAX}개까지예요`);
    const lines = fields.addRules.map((r) => Trial.line(r));
    const seen = new Set(lines.map((l) => `${l.kind}:${l.term}`));
    if (seen.size !== lines.length)
      throw new RuleViolation('같은 종류 · 낱말의 규칙이 두 번 있어요');
    const weights = fields.weights === null ? null : Weights.clean(fields.weights);
    const retire = [...new Set(fields.retireRuleIds)];
    if (lines.length === 0 && retire.length === 0 && weights === null)
      throw new RuleViolation('바꿀 규칙이나 가중치를 하나 이상 넣어 주세요');
    if (fields.skipPilot && fields.createdBy !== 'owner')
      throw new RuleViolation('시범 건너뛰기는 관리자의 견주기만 돼요');
    return new Trial(
      {
        id: BaseEntity.newId(),
        space_id: fields.spaceId,
        add_rules: lines,
        retire_rule_ids: retire,
        weights,
        why: fields.why,
        status: 'comparing',
        skip_pilot: fields.skipPilot,
        compare: null,
        pilot: null,
        created_by: fields.createdBy,
        task_id: fields.taskId,
        created_at: now,
        decided_at: null,
      },
      true,
    );
  }

  static restore(row: TrialRow): Trial {
    return new Trial(row);
  }

  get spaceId(): string {
    return this.row.space_id;
  }

  get createdBy(): TrialCreatedBy {
    return this.row.created_by;
  }

  get taskId(): string | null {
    return this.row.task_id;
  }

  get lines(): readonly TrialRuleLine[] {
    return TrialSet.lines(this.row.add_rules);
  }

  get retireIds(): readonly string[] {
    return this.row.retire_rule_ids;
  }

  get weights(): Readonly<Record<string, number>> | null {
    return this.row.weights as Readonly<Record<string, number>> | null;
  }

  /** 견주기가 끝남 (서버): 통과면 시범(관리자가 건너뛰기를 골랐으면 won), 아니면 lost */
  compared(result: ReturnType<typeof TrialRules.compare>, now: Date): void {
    this.assertStatus('comparing');
    this.put('compare', { ...result, at: now.toISOString() });
    if (this.row.skip_pilot) this.win();
    else if (!result.passed) this.end('lost', now);
    else {
      this.put('status', 'piloting');
      this.put('pilot', { startedAt: now.toISOString() });
    }
  }

  /** 시범을 시작한 때 */
  get pilotStartedAt(): Date {
    const at = (this.row.pilot as { startedAt?: string } | null)?.startedAt;
    return at ? new Date(at) : this.row.created_at;
  }

  /** 시범이 끝남 (서버): won · lost, 모이지 않았으면 thin(won으로 올리고 관리자가 본다) */
  piloted(signals: { now: ArmSignals; pilot: ArmSignals }, now: Date): void {
    this.assertStatus('piloting');
    const verdict = TrialRules.pilotVerdict(signals.now, signals.pilot);
    this.put('pilot', {
      ...(this.row.pilot as object),
      now: signals.now,
      pilot: signals.pilot,
      verdict,
      endedAt: now.toISOString(),
    });
    if (verdict === 'lost') this.end('lost', now);
    else this.win();
  }

  /** 반영 (관리자): won에서만 */
  adopt(now: Date): void {
    if (this.row.status !== 'won')
      throw new RuleViolation('반영은 견주기 · 시범을 통과한 것만 돼요').because('not_ready');
    this.end('adopted', now);
  }

  /** 버리기 (관리자): 끝나지 않은 것만 */
  drop(now: Date): void {
    if (!['comparing', 'piloting', 'won'].includes(this.row.status))
      throw new Conflict('이미 끝난 견주기예요');
    this.end('dropped', now);
  }

  view(): TrialView {
    return new TrialView(this.row, []);
  }

  /** 더할 규칙 한 줄: 종류 · 낱말 · 값 모양 (RuleValues) */
  private static line(raw: {
    kind: string;
    term: string;
    value: Readonly<Record<string, unknown>>;
  }): TrialRuleLine {
    if (!ValueList.has(RULE_KIND, raw.kind))
      throw new RuleViolation(`kind는 ${RULE_KIND.join(' · ')} 중 하나예요`);
    return {
      kind: raw.kind,
      term: RuleValues.term(raw.term),
      value: RuleValues.clean(raw.kind, raw.value),
    };
  }

  private win(): void {
    this.put('status', 'won');
    this.record(
      new DomainEvent(Trial.WON, 1, this.row.space_id, { trialId: this.id, why: this.row.why }),
    );
  }

  private end(status: 'lost' | 'adopted' | 'dropped', now: Date): void {
    this.put('status', status);
    this.put('decided_at', now);
  }

  private assertStatus(status: TrialRow['status']): void {
    if (this.row.status !== status) throw new Conflict('견주기의 상태가 바뀌었어요');
  }
}
