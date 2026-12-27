import { BaseEntity, Conflict, TableEntity } from '../../platform';
import type { RuleNew, RuleRow, RuleState } from '../session.tables';
import { SessionRulePolicy } from './session-rule.policy';

/** 규칙이 나온 자리: 말한 사람 · 지킬 자리 (비어 있으면 그 사람의 모든 일) */
export interface RuleOrigin {
  readonly spaceId: string;
  readonly ownerId: string | null;
  readonly place: string | null;
}

/**
 * 되풀이된 지적 하나 (session.rules, docs/세션.md 12장). 글 · 자리 · 말한 사람은 바뀌지 않는다 (트리거가 막는다).
 * 후보 → 켜짐 → 끔. 사람이 쓰거나 끈 것은 AI가 다시 바꾸지 못한다 (원칙 3)
 */
export class SessionRule extends TableEntity<RuleRow, RuleNew> {
  static candidate(origin: RuleOrigin, rule: string, now: Date): SessionRule {
    SessionRulePolicy.assertAllowed(rule);
    return new SessionRule(
      {
        id: BaseEntity.newId(),
        space_id: origin.spaceId,
        owner_id: origin.ownerId,
        team: false,
        place: origin.place,
        rule,
        state: 'candidate',
        written_by: 'ai',
        active_at: null,
        closed_by: null,
        replaced_by: null,
        created_at: now,
        updated_at: now,
        version: 1,
      },
      true,
    );
  }

  static restore(row: RuleRow): SessionRule {
    return new SessionRule(row);
  }

  get ownerId(): string | null {
    return this.row.owner_id;
  }

  get team(): boolean {
    return this.row.team;
  }

  get place(): string | null {
    return this.row.place;
  }

  get text(): string {
    return this.row.rule;
  }

  get state(): RuleState {
    return this.row.state;
  }

  /** 이 때에 켜져 있었나: 그 뒤에 또 한 말은 "안 지켜짐"이다 */
  heldAt(when: Date): boolean {
    const { state, active_at } = this.row;
    return state === 'active' && active_at !== null && active_at < when;
  }

  /** 또 말했다. 대화 수가 차거나 분명히 말했으면 켠다. 사람이 끈 것은 그대로 */
  heard(talks: number, plain: boolean, now: Date): void {
    if (this.row.state === 'active' || this.row.closed_by === 'person' || this.row.replaced_by)
      return;
    if (talks >= SessionRulePolicy.TALKS || plain) this.open(now);
  }

  /** 지금 이 세션에 붙거나 견줄 수 있는 남의 저장소 규칙인가 */
  foreignTo(ownerId: string | null): boolean {
    return !this.row.team && this.row.owner_id !== ownerId;
  }

  /** 다른 사람도 같은 저장소에서 같은 말을 했다: 팀 규칙이 된다 */
  shareWithTeam(now: Date): void {
    if (this.row.place === null || this.row.closed_by === 'person') return;
    this.put('team', true);
    if (this.row.state !== 'active') this.open(now);
  }

  /** 새 말이 이 규칙과 반대다. 사람이 쓴 규칙은 그대로 */
  endedBy(newer: SessionRule | null, now: Date): void {
    if (this.row.written_by === 'person' || this.row.state === 'off') return;
    this.close('ai', newer?.id ?? null, now);
  }

  /** 사람이 켜고 끈다 */
  turn(on: boolean, now: Date): void {
    if (this.row.replaced_by) throw new Conflict('새 글로 바뀐 규칙이에요');
    if (on && this.row.state !== 'active') this.open(now);
    if (!on && this.row.state !== 'off') this.close('person', null, now);
  }

  /** 사람이 글을 고친다: 이 줄은 끄고 사람이 쓴 새 줄을 준다 */
  rewrite(rule: string, now: Date): SessionRule {
    if (this.row.replaced_by) throw new Conflict('새 글로 바뀐 규칙이에요');
    SessionRulePolicy.assertAllowed(rule);
    const fresh = new SessionRule(
      {
        ...this.row,
        id: BaseEntity.newId(),
        rule,
        state: 'active',
        written_by: 'person',
        active_at: now,
        closed_by: null,
        replaced_by: null,
        created_at: now,
        updated_at: now,
        version: 1,
      },
      true,
    );
    this.close('person', fresh.id, now);
    return fresh;
  }

  private open(now: Date): void {
    this.put('state', 'active');
    this.put('active_at', now);
    this.put('closed_by', null);
    this.put('updated_at', now);
  }

  private close(by: 'ai' | 'person', replacedBy: string | null, now: Date): void {
    this.put('state', 'off');
    this.put('closed_by', by);
    this.put('replaced_by', replacedBy);
    this.put('updated_at', now);
  }
}
