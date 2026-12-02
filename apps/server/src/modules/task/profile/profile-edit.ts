import {
  RuleViolation,
  type SettingChangeInput,
  type SettingShape,
  type Sql,
} from '../../platform';
import { ProfileNote } from './profile-note';
import { ProfileNoteRepository } from './profile-note.repository';

/**
 * AI가 제안한 기록 바꾸기 한 번을 부르는 쪽의 트랜잭션에서 (Moida 2 S4b, RuleEdit과 같은 모양). 미리 해 보기와 승인 뒤 적용이 같은 줄.
 *   create { block, body, certainty?, source?, ends? }: 새 줄 (certainty 기본 inferred). ends(줄 id 10개까지)는 끝낸다
 *     → 사실이 바뀌면 새 줄 + 옛 줄 끝내기 (원칙 2: 옛 줄은 남는다)
 *   edit { end: true }: 줄 하나 끝내기
 * AI는 관리자가 쓴 줄을 끝내지 못한다 (원칙 3, ProfileNote.end). 저장은 부르는 쪽이 정한다
 */
export class ProfileEdit {
  static readonly SETTING: SettingShape = {
    setting: 'profile',
    list: 'notes',
    ops: ['create', 'edit'],
    fields: ['block', 'body', 'certainty', 'source', 'ends', 'end'],
    target: 'id',
    versioned: true,
    grants: [],
  };
  static readonly ENDS_MAX = 10;

  constructor(
    private readonly tx: Sql,
    private readonly spaceId: string,
  ) {}

  /** 바꾼 줄들 (저장할 차례대로) */
  async apply(
    change: SettingChangeInput,
    approvalId: string | null,
    now: Date,
  ): Promise<ProfileNote[]> {
    const notes = new ProfileNoteRepository(this.tx);
    const { block, body, certainty, source, ends, end } = change.body;
    if (change.op !== 'create') {
      if (end !== true || block !== undefined || body !== undefined)
        throw new RuleViolation(
          '기록의 글은 바꾸지 않아요: op edit은 { end: true }, 새 글은 op create',
        );
      const note = await notes.lock(this.spaceId, String(change.targetId));
      note.assertVersion(change.version);
      note.end(ProfileNote.AI, now);
      return [note];
    }
    if (typeof body !== 'string' || typeof block !== 'string')
      throw new RuleViolation('block · body가 있어야 해요');
    const old: ProfileNote[] = [];
    for (const id of [...new Set(ProfileEdit.idsOf(ends))].sort()) {
      const note = await notes.lock(this.spaceId, id);
      note.end(ProfileNote.AI, now);
      old.push(note);
    }
    const freed = old.filter((n) => n.block === block).reduce((s, n) => s + n.length, 0);
    const made = ProfileNote.open(
      {
        spaceId: this.spaceId,
        block,
        body,
        certainty: typeof certainty === 'string' ? certainty : ProfileNote.INFERRED,
        writtenBy: ProfileNote.AI,
        source: typeof source === 'string' ? source : null,
        approvalId,
      },
      (await notes.liveLength(this.spaceId, block)) - freed,
      now,
    );
    return [...old, made];
  }

  private static idsOf(value: unknown): string[] {
    if (value === undefined || value === null) return [];
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
    if (
      !Array.isArray(value) ||
      value.length > ProfileEdit.ENDS_MAX ||
      !value.every((v) => typeof v === 'string' && uuid.test(v))
    )
      throw new RuleViolation(`ends는 기록 id ${ProfileEdit.ENDS_MAX}개까지예요`);
    return value as string[];
  }
}
