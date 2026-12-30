import { TableRepository } from '../../platform';
import { notes } from '../session.schema';
import type { NoteRow } from '../session.tables';
import { SessionNote } from './session-note';

// session.notes ↔ SessionNote
export class SessionNoteRepository extends TableRepository<NoteRow, SessionNote> {
  protected readonly table = notes;
  protected readonly noun = '결론';

  protected toEntity(row: NoteRow): SessionNote {
    return SessionNote.restore(row);
  }

  /** 꺼낼 때 준 결론들을 id 차례로 잠근다 */
  async lockAll(spaceId: string, ids: readonly string[]): Promise<Map<string, SessionNote>> {
    const rows = await this.sql<NoteRow[]>`
      SELECT * FROM session.notes WHERE space_id = ${spaceId} AND id = ANY(${ids}::uuid[])
       ORDER BY id FOR UPDATE`;
    return new Map(rows.map((r) => [r.id, this.toEntity(r)]));
  }
}
