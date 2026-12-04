import { BaseEntity, Conflict, RuleViolation, TableEntity, ValueList } from '../../platform';
import {
  CONFIG_TRIAL_KIND,
  type ConfigTrialKind,
  type ConfigTrialNew,
  type ConfigTrialRow,
} from '../task.tables';
import type { ConfigTrialOutcome } from './config-trial.policy';
import { ConfigTrials } from './config-trial.policy';
import { ConfigTrialView } from './config-trial.view';

/** 견주기를 여는 칸 (관리자의 POST api/config-trials · Moda의 능력 task.trial.propose) */
export interface ConfigTrialFields {
  kind: string;
  agentId: string | null;
  candidate: string;
  reason: string;
  costMargin: number | null;
}

// 설정 견주기 하나 (task.config_trials, docs/운영.md 13.5 P7 · D27). 규칙은 ConfigTrials.
// proposed → running(관리자가 승인하면 골든 비교) → piloting(이기면 시범) → won(반영 대기) → adopted(관리자가 반영) / dropped.
// 엔진 어댑터는 코드에 있고(D27), 견주기는 이미 있는 엔진 · 모델 · 커넥터 · 지시문 틀 버전 · 도구 설명 버전 가운데 하나를 고르는 것이다
export class ConfigTrial extends TableEntity<ConfigTrialRow, ConfigTrialNew> {
  static readonly REASON_MAX = 500;
  static readonly NOTE_MAX = 300;
  static readonly MARGIN_DEFAULT = 20;
  /** 공간에 한 번에 열어 둘 견주기 (proposed · running · piloting · won) */
  static readonly OPEN_MAX = 10;

  static propose(
    spaceId: string,
    f: ConfigTrialFields,
    by: 'ai' | 'owner',
    sourceTaskId: string | null,
    now: Date,
  ): ConfigTrial {
    if (!ValueList.has(CONFIG_TRIAL_KIND, f.kind))
      throw new RuleViolation(`kind는 ${CONFIG_TRIAL_KIND.join(' · ')} 중 하나예요`);
    const agentless = ConfigTrials.agentless(f.kind);
    if (agentless !== (f.agentId === null))
      throw new RuleViolation(
        agentless ? '지시문 틀 · 도구 설명은 에이전트 없이 견줘요' : 'agent_id가 있어야 해요',
      );
    const candidate = f.candidate.trim();
    if (candidate === '' || candidate.length > 120)
      throw new RuleViolation('candidate는 1~120자예요');
    if (f.kind === 'prompt' && !/^[1-9][0-9]{0,8}$/.test(candidate))
      throw new RuleViolation('지시문 틀의 candidate는 콘솔 버전 번호예요');
    if (f.kind === 'tool_text' && ConfigTrials.toolText(candidate) === null)
      throw new RuleViolation(
        '도구 설명의 candidate는 "<도구>@<콘솔 버전>"이에요 (예: delegate_task@3)',
      );
    return new ConfigTrial(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        kind: f.kind,
        agent_id: f.agentId,
        candidate,
        reason: f.reason.trim().slice(0, ConfigTrial.REASON_MAX),
        proposed_by: by,
        source_task_id: sourceTaskId,
        status: 'proposed',
        cost_margin: f.costMargin ?? ConfigTrial.MARGIN_DEFAULT,
        created_at: now,
        updated_at: now,
      },
      true,
    );
  }

  static restore(row: ConfigTrialRow): ConfigTrial {
    return new ConfigTrial(row);
  }

  get kind(): ConfigTrialKind {
    return this.row.kind;
  }

  get agentId(): string | null {
    return this.row.agent_id;
  }

  get candidate(): string {
    return this.row.candidate;
  }

  get costMargin(): number {
    return this.row.cost_margin;
  }

  get running(): boolean {
    return this.row.status === 'running';
  }

  get piloting(): boolean {
    return this.row.status === 'piloting';
  }

  get pilotStartedAt(): Date | null {
    return this.row.pilot_started_at;
  }

  /** 관리자가 승인했다: 지금 값을 적고 골든 비교를 연다 */
  start(current: string, now: Date): void {
    this.assertStatus('proposed');
    if (current === this.row.candidate) throw new RuleViolation('지금 설정과 같은 값이에요');
    this.put('status', 'running');
    this.put('current', current.slice(0, 120));
    this.put('started_at', now);
    this.put('updated_at', now);
  }

  /** 골든 비교가 정해졌다: 이기면 시범(엔진은 바로 반영 대기), 지면 내린다 */
  settle(outcome: ConfigTrialOutcome, now: Date): void {
    this.assertStatus('running');
    this.put('result', { ...this.result, golden: outcome });
    this.put('updated_at', now);
    if (!outcome.won) {
      const why = outcome.costOk
        ? '골든 과제에서 지금 설정보다 나빴어요'
        : '토큰이 한도보다 많았어요';
      this.close('dropped', why, now);
      return;
    }
    if (ConfigTrials.skipsPilot(this.row.kind)) {
      this.put('status', 'won');
      return;
    }
    this.put('status', 'piloting');
    this.put('pilot_started_at', now);
  }

  /** 시범이 정해졌다 (SkillPilot.decide): promote면 반영 대기, drop · expire면 내린다 */
  judgePilot(
    decision: 'promote' | 'drop' | 'expire',
    rates: { pilot: number | null; now: number | null },
    now: Date,
  ): void {
    this.assertStatus('piloting');
    this.put('result', { ...this.result, pilot: rates });
    this.put('updated_at', now);
    if (decision === 'promote') this.put('status', 'won');
    else
      this.close(
        'dropped',
        decision === 'drop'
          ? '시범에서 지금 설정보다 나빴어요'
          : '시범 기간 안에 일이 모이지 않았어요',
        now,
      );
  }

  /** 관리자가 반영했다 (설정은 부르는 쪽이 같은 트랜잭션에서 바꾼다) */
  adopt(now: Date): void {
    this.assertStatus('won');
    this.close('adopted', '', now);
  }

  /** 관리자가 거둔다 (정하기 전 어디서나) */
  drop(note: string, now: Date): void {
    if (this.row.status === 'adopted' || this.row.status === 'dropped')
      throw new Conflict('이미 정한 견주기예요');
    this.close('dropped', note.trim() || '관리자가 거뒀어요', now);
  }

  view(): ConfigTrialView {
    return new ConfigTrialView(this.row);
  }

  private get result(): Record<string, unknown> {
    return (this.row.result ?? {}) as Record<string, unknown>;
  }

  private close(status: 'adopted' | 'dropped', note: string, now: Date): void {
    this.put('status', status);
    this.put('note', note.slice(0, ConfigTrial.NOTE_MAX));
    this.put('decided_at', now);
    this.put('updated_at', now);
  }

  private assertStatus(expected: ConfigTrialRow['status']): void {
    if (this.row.status !== expected)
      throw new Conflict(`${expected} 상태의 견주기만 할 수 있어요`);
  }
}
