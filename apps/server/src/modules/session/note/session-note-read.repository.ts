import { SessionLearnReadRepository } from '../learn/session-learn-read.repository';
import { noteReads } from '../session.schema';
import type { NoteReadRow } from '../session.tables';
import { SessionNoteRead } from './session-note-read';

// session.note_reads ↔ SessionNoteRead
export class SessionNoteReadRepository extends SessionLearnReadRepository<SessionNoteRead> {
  protected readonly table = noteReads;

  protected toEntity(row: NoteReadRow): SessionNoteRead {
    return SessionNoteRead.restore(row);
  }

  protected open(spaceId: string, sessionId: string, now: Date): SessionNoteRead {
    return SessionNoteRead.open(spaceId, sessionId, now);
  }
}
