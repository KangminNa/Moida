import type { NoteEndedHow, NoteKind, NoteState, NoteWrittenBy } from '../session.tables';

/** MCP session_note_take의 답: 모델에게 줄 글 하나. 없으면 null */
export class SessionNoteTakeView {
  constructor(private readonly item: { readonly id: string; readonly ask: string } | null) {}

  toJSON() {
    return { item: this.item };
  }
}

/** MCP session_note_answer의 답: 남긴 줄 · 근거가 맞지 않아 버린 줄 · 끝난 옛 줄 */
export class SessionNoteAnswerView {
  constructor(
    private readonly added: number,
    private readonly refused: number,
    private readonly ended: number,
  ) {}

  toJSON() {
    return { added: this.added, refused: this.refused, ended: this.ended };
  }
}

export type NoteListRow = {
  id: string;
  kind: NoteKind;
  note: string;
  n: number;
  line: number | null;
  state: NoteState;
  written_by: NoteWrittenBy;
  version: number;
  ended_session_id: string | null;
  ended_n: number | null;
  ended_how: NoteEndedHow | null;
  ended_title: string | null;
  ended_at: Date | null;
  ended_line: number | null;
};

/** GET api/sessions/:id/notes · PATCH api/session-notes/:id의 답 */
export class SessionNoteListView {
  constructor(
    private readonly rows: readonly NoteListRow[],
    private readonly editable: boolean,
  ) {}

  toJSON() {
    return {
      editable: this.editable,
      notes: this.rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        text: r.note,
        /** 근거 회차와 그 첫 줄 */
        n: r.n,
        line: r.line,
        on: r.state === 'active',
        byPerson: r.written_by === 'person',
        version: r.version,
        /** AI가 끈 줄이면 끝난 세션과 회차 (13c장) */
        ended: SessionNoteListView.ended(r),
      })),
    };
  }

  private static ended(r: NoteListRow) {
    if (r.ended_session_id === null || r.ended_n === null || r.ended_how === null) return null;
    return {
      how: r.ended_how,
      sessionId: r.ended_session_id,
      title: r.ended_title,
      n: r.ended_n,
      line: r.ended_line,
      at: r.ended_at?.toISOString() ?? null,
    };
  }
}
