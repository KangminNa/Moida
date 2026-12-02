import { TableRepository } from '../../platform';
import { profileNotes } from '../task.schema';
import type { ProfileNoteRow } from '../task.tables';
import { ProfileNote } from './profile-note';

// task.profile_notes ↔ ProfileNote (Moida 2 S4b)
export class ProfileNoteRepository extends TableRepository<ProfileNoteRow, ProfileNote> {
  protected readonly table = profileNotes;
  protected readonly noun = '기록';

  protected toEntity(row: ProfileNoteRow): ProfileNote {
    return ProfileNote.restore(row);
  }

  /** 블록의 끝내지 않은 줄의 글자 수 합. 공간 · 블록마다 잠근다 (동시에 써도 상한을 넘지 않게) */
  async liveLength(spaceId: string, block: string): Promise<number> {
    await this
      .sql`SELECT pg_advisory_xact_lock(hashtextextended(${`task.profile_notes:${spaceId}:${block}`}, 0))`;
    const [row] = await this.sql<{ n: number }[]>`
      SELECT coalesce(sum(char_length(body)), 0)::int AS n FROM task.profile_notes
      WHERE space_id = ${spaceId} AND block = ${block} AND ended_at IS NULL`;
    return Number(row?.n ?? 0);
  }

  /** 관리자가 지우라고 한 줄을 완전히 지운다 (원칙 2의 예외, 운영.md 7장) */
  async remove(note: ProfileNote): Promise<void> {
    await this.deleteRows(profileNotes, { id: note.id });
  }
}
