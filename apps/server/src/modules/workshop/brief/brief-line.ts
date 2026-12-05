import { BaseEntity, DomainEvent, RuleViolation, TableEntity, ValueList } from '../../platform';
import {
  BRIEF_LINE_SECTION,
  type BriefLineByKind,
  type BriefLineNew,
  type BriefLineRow,
} from '../workshop.tables';
import { BriefLineView } from './brief.view';

// 작업 기억의 한 줄 (workshop.brief_lines, 작업장 W3a, docs/작업장.md 14.1). 칸은 목표 · 결정 · 버린 안 · 피드백 경향 · 열린 질문 · 다음 할 일.
// 글 · 칸 · 쓴 쪽은 고치지 않는다 (원칙 2, 트리거): 바뀐 사실은 옛 줄을 끝내고 새 줄을 쓴다.
// 에이전트는 자기가 쓴 줄만 끝내고, 관리자가 쓴 줄에는 끝낼 것 제안만 남긴다 (원칙 3)
export class BriefLine extends TableEntity<BriefLineRow, BriefLineNew> {
  static readonly CHANGED = 'workshop.brief.changed';
  static readonly BODY_MAX = 300;
  /** 작업마다 끝내지 않은 줄의 글자 수 합의 상한: 작업에 묶인 모든 일의 지시문에 실리므로 짧게 */
  static readonly ROOM_MAX = 6000;
  static readonly SECTION_NAMES: Readonly<Record<BriefLineRow['section'], string>> = {
    goal: '목표',
    decision: '결정',
    rejected: '버린 안',
    feedback: '피드백 경향',
    question: '열린 질문',
    next: '다음 할 일',
  };

  /** 새 줄. live는 그 작업의 끝내지 않은 줄의 글자 수 합 (상한 확인) */
  static open(
    fields: { spaceId: string; roomId: string; section: string; taskId: string | null },
    body: string,
    by: [BriefLineByKind, string | null],
    live: number,
    now: Date,
  ): BriefLine {
    const text = body.replace(/\s+/g, ' ').trim();
    if (text.length < 1 || text.length > BriefLine.BODY_MAX)
      throw new RuleViolation(`기억은 1~${BriefLine.BODY_MAX}자 한 줄이에요`).because('brief_body');
    if (!ValueList.has(BRIEF_LINE_SECTION, fields.section))
      throw new RuleViolation(`section은 ${BRIEF_LINE_SECTION.join(' · ')} 중 하나예요`).because(
        'brief_section',
      );
    if (live + text.length > BriefLine.ROOM_MAX)
      throw new RuleViolation(
        `작업 기억이 ${BriefLine.ROOM_MAX}자를 넘어요: 옛 줄을 끝내거나 합친 뒤 써 주세요`,
      ).because('brief_full');
    const line = new BriefLine(
      {
        id: BaseEntity.newId(),
        space_id: fields.spaceId,
        room_id: fields.roomId,
        section: fields.section,
        body: text,
        by_kind: by[0],
        by_id: by[1],
        task_id: fields.taskId,
        ended_at: null,
        ended_by: null,
        proposed_end: null,
        proposed_by: null,
        created_at: now,
      },
      true,
    );
    line.touch();
    return line;
  }

  static restore(row: BriefLineRow): BriefLine {
    return new BriefLine(row);
  }

  get roomId(): string {
    return this.row.room_id;
  }

  get byOwner(): boolean {
    return this.row.by_kind === 'owner';
  }

  /** 끝내기. 에이전트는 관리자가 쓴 줄을 끝내지 못한다 (propose로) */
  end(by: BriefLineByKind, now: Date): void {
    if (this.row.ended_at !== null)
      throw new RuleViolation('이미 끝낸 줄이에요').because('brief_ended');
    if (by === 'agent' && this.byOwner)
      throw new RuleViolation(
        '관리자가 쓴 줄은 에이전트가 끝내지 못해요 (끝낼 것 제안으로 남겨요)',
      ).because('brief_owner_line');
    this.put('proposed_end', null);
    this.put('proposed_by', null);
    this.put('ended_at', now);
    this.put('ended_by', by);
    this.touch();
  }

  /** 에이전트가 관리자 줄에 끝낼 것을 제안한다 (원칙 3). 앞 제안은 새 까닭으로 바뀐다 */
  propose(reason: string, agentId: string | null): void {
    if (this.row.ended_at !== null)
      throw new RuleViolation('이미 끝낸 줄이에요').because('brief_ended');
    if (!this.byOwner)
      throw new RuleViolation('에이전트가 쓴 줄은 바로 끝내요').because('brief_not_owner_line');
    const text = reason.replace(/\s+/g, ' ').trim().slice(0, BriefLine.BODY_MAX);
    if (text.length < 1) throw new RuleViolation('끝낼 까닭을 적어 주세요').because('brief_reason');
    this.put('proposed_end', text);
    this.put('proposed_by', agentId);
    this.touch();
  }

  /** 관리자가 제안을 정한다: 받아들이면 끝내고, 버리면 제안만 지운다 */
  settle(accept: boolean, now: Date): void {
    if (this.row.proposed_end === null)
      throw new RuleViolation('끝낼 것 제안이 없는 줄이에요').because('brief_no_proposal');
    if (accept) {
      this.end('owner', now);
      return;
    }
    this.put('proposed_end', null);
    this.put('proposed_by', null);
    this.touch();
  }

  view(): BriefLineView {
    return new BriefLineView(this.row);
  }

  private touch(): void {
    this.record(
      new DomainEvent(BriefLine.CHANGED, 1, this.row.space_id, {
        roomId: this.row.room_id,
        lineId: this.id,
      }),
    );
  }
}
