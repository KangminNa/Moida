import { BaseEntity, RuleViolation, TableEntity, ValueList } from '../../platform';
import {
  PROFILE_NOTE_BLOCK,
  PROFILE_NOTE_CERTAINTY,
  type ProfileNoteNew,
  type ProfileNoteRow,
} from '../task.tables';
import { ProfileNoteView } from './profile-note.view';

/** 줄을 쓴 쪽 */
type Writer = ProfileNoteRow['written_by'];

// 나에 대한 기록의 한 줄 (task.profile_notes, Moida 2 S4b, docs/운영.md 7장). 블록은 나(me) · 회사(company) · 일하는 방식(work).
// 관리자가 쓴 줄은 늘 확정(stated), AI가 쓴 줄은 확정(관리자가 직접 한 말을 옮김) · 추정(짐작). 글 · 블록은 고치지 않는다(원칙 2, 트리거):
// 바뀐 사실은 옛 줄을 끝내고(end) 새 줄을 쓴다. AI는 관리자가 쓴 줄을 끝내지 못한다 (원칙 3)
export class ProfileNote extends TableEntity<ProfileNoteRow, ProfileNoteNew> {
  static readonly OWNER: Writer = 'owner';
  static readonly AI: Writer = 'ai';
  static readonly STATED = 'stated';
  static readonly INFERRED = 'inferred';
  static readonly BODY_MAX = 300;
  /** 블록마다 끝내지 않은 줄의 글자 수 합의 상한: 모든 일의 지시문에 실리므로 짧게 (운영.md 7장의 2,000자) */
  static readonly BLOCK_MAX = 2000;
  static readonly BLOCK_NAMES: Readonly<Record<ProfileNoteRow['block'], string>> = {
    me: '나',
    company: '회사',
    work: '일하는 방식',
  };

  /**
   * 새 줄. live는 그 블록의 끝내지 않은 줄의 글자 수 합 (상한 확인).
   * approvalId는 AI의 제안을 승인한 결재 (관리자가 바로 쓰면 null)
   */
  static open(
    fields: {
      spaceId: string;
      block: string;
      body: string;
      certainty: string;
      writtenBy: Writer;
      source: string | null;
      approvalId: string | null;
    },
    live: number,
    now: Date,
  ): ProfileNote {
    const body = fields.body.replace(/\s+/g, ' ').trim();
    if (body.length < 1 || body.length > ProfileNote.BODY_MAX)
      throw new RuleViolation(`기록은 1~${ProfileNote.BODY_MAX}자 한 줄이에요`);
    if (!ValueList.has(PROFILE_NOTE_BLOCK, fields.block))
      throw new RuleViolation(`block은 ${PROFILE_NOTE_BLOCK.join(' · ')} 중 하나예요`);
    if (!ValueList.has(PROFILE_NOTE_CERTAINTY, fields.certainty))
      throw new RuleViolation(`certainty는 ${PROFILE_NOTE_CERTAINTY.join(' · ')} 중 하나예요`);
    if (fields.writtenBy === ProfileNote.OWNER && fields.certainty !== ProfileNote.STATED)
      throw new RuleViolation('관리자가 쓴 기록은 확정이에요');
    if (live + body.length > ProfileNote.BLOCK_MAX)
      throw new RuleViolation(
        `${ProfileNote.BLOCK_NAMES[fields.block]} 블록이 ${ProfileNote.BLOCK_MAX}자를 넘어요: 옛 줄을 끝내거나 합친 뒤 써 주세요`,
      );
    return new ProfileNote(
      {
        id: BaseEntity.newId(),
        space_id: fields.spaceId,
        block: fields.block,
        body,
        certainty: fields.certainty,
        written_by: fields.writtenBy,
        source: fields.source?.trim().slice(0, 300) || null,
        approval_id: fields.approvalId,
        ended_at: null,
        ended_by: null,
        created_at: now,
      },
      true,
    );
  }

  static restore(row: ProfileNoteRow): ProfileNote {
    return new ProfileNote(row);
  }

  get live(): boolean {
    return this.row.ended_at === null;
  }

  get block(): string {
    return this.row.block;
  }

  /** 글자 수 (블록 상한을 셀 때) */
  get length(): number {
    return this.row.body.length;
  }

  get byOwner(): boolean {
    return this.row.written_by === ProfileNote.OWNER;
  }

  /** 끝내기 (유효 끝). AI는 관리자가 쓴 줄을 끝내지 못한다. 이미 끝났으면 409 대신 그대로 둘 수 없어 거절 */
  end(by: Writer, now: Date): void {
    if (!this.live) throw new RuleViolation('이미 끝낸 기록이에요');
    if (by === ProfileNote.AI && this.byOwner)
      throw new RuleViolation(
        '관리자가 쓴 기록은 AI가 끝내지 못해요 (관리자에게 바꿀 내용을 알려요)',
      );
    this.put('ended_at', now);
    this.put('ended_by', by);
  }

  view(): ProfileNoteView {
    return new ProfileNoteView(this.row);
  }
}
