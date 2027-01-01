import { SessionLearnReadRepository } from '../learn/session-learn-read.repository';
import { leftReads } from '../session.schema';
import type { LeftReadRow } from '../session.tables';
import { SessionLeftRead } from './session-left-read';

// session.left_reads ↔ SessionLeftRead
export class SessionLeftReadRepository extends SessionLearnReadRepository<SessionLeftRead> {
  protected readonly table = leftReads;

  protected toEntity(row: LeftReadRow): SessionLeftRead {
    return SessionLeftRead.restore(row);
  }

  protected open(spaceId: string, sessionId: string, now: Date): SessionLeftRead {
    return SessionLeftRead.open(spaceId, sessionId, now);
  }
}
