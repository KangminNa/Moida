import { type LearnGiven, SessionLearnRead } from '../learn/session-learn-read';
import type { NoteReadRow } from '../session.tables';

/** 꺼낼 때 모델에게 준 것 */
export interface NoteGiven extends LearnGiven {
  /** c1부터의 결론 id */
  readonly notes: readonly string[];
}

/** 세션 하나를 결론 뽑기로 어디까지 읽었나 (session.note_reads) */
export class SessionNoteRead extends SessionLearnRead<NoteGiven> {
  static open(spaceId: string, sessionId: string, now: Date): SessionNoteRead {
    return new SessionNoteRead(SessionLearnRead.blank(spaceId, sessionId, now), true);
  }

  static restore(row: NoteReadRow): SessionNoteRead {
    return new SessionNoteRead(row);
  }
}
