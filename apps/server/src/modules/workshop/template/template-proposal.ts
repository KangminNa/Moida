import { BaseEntity, Conflict, DomainEvent, RuleViolation, TableEntity } from '../../platform';
import type { TemplateProposalNew, TemplateProposalRow } from '../workshop.tables';
import { Template } from './template';
import { TemplateRules } from './template-rules.policy';

// 템플릿 제안 하나 (workshop.template_proposals, W4a, docs/작업장.md 15.1): 작업을 보관할 때의 회고(room_retro)가
// 그 작업에 고른 템플릿마다 하나까지 낸다 (원칙 3: AI는 템플릿을 바로 고치지 않는다).
// pending → accepted (관리자가 받으면 템플릿의 새 버전) · rejected. 한 번만 정한다
export class TemplateProposal extends TableEntity<TemplateProposalRow, TemplateProposalNew> {
  static readonly CHANGED = 'workshop.template.changed';

  static open(
    fields: { spaceId: string; templateId: string; roomId: string; taskId: string | null },
    baseN: number,
    change: { guide: string; rules: unknown; reason: string },
    now: Date,
  ): TemplateProposal {
    const guide = change.guide.trim();
    if (guide.length > Template.GUIDE_MAX)
      throw new RuleViolation(`안내는 ${Template.GUIDE_MAX}자까지예요`).because('template_guide');
    const reason = change.reason.trim();
    if (reason.length < 1 || reason.length > 1000)
      throw new RuleViolation('까닭은 1~1000자예요').because('proposal_reason');
    const proposal = new TemplateProposal(
      {
        id: BaseEntity.newId(),
        space_id: fields.spaceId,
        template_id: fields.templateId,
        room_id: fields.roomId,
        task_id: fields.taskId,
        base_n: baseN,
        guide,
        rules: TemplateRules.of(change.rules).toJSON(),
        reason,
        state: 'pending',
        decided_at: null,
        created_at: now,
      },
      true,
    );
    proposal.touch();
    return proposal;
  }

  static restore(row: TemplateProposalRow): TemplateProposal {
    return new TemplateProposal(row);
  }

  get templateId(): string {
    return this.row.template_id;
  }

  get baseN(): number {
    return this.row.base_n;
  }

  get guide(): string {
    return this.row.guide;
  }

  get rules(): unknown {
    return this.row.rules;
  }

  /** 작업 × 템플릿마다 제안은 하나 (already: 이미 있나) */
  assertFirst(already: boolean): void {
    if (already)
      throw new Conflict('이 작업은 이 템플릿에 이미 제안했어요').because('proposal_exists');
  }

  /** 정하기: 받거나 버린다. 이미 정했으면 409 */
  decide(accept: boolean, now: Date): void {
    if (this.row.state !== 'pending')
      throw new Conflict('이미 정한 제안이에요').because('proposal_decided');
    this.put('state', accept ? 'accepted' : 'rejected');
    this.put('decided_at', now);
    this.touch();
  }

  private touch(): void {
    this.record(
      new DomainEvent(TemplateProposal.CHANGED, 1, this.row.space_id, {
        templateId: this.row.template_id,
        n: this.row.base_n,
      }),
    );
  }
}
