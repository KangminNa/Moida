import { ChangeSignal, TableRepository } from '../../platform';
import { appNotes } from '../hub.schema';
import type { AppNoteRow } from '../hub.tables';
import { AppNote } from './app-note';
import type { AppPlace } from './app-place.policy';

// hub.app_notes ↔ AppNote. 판(hub.app_note_revisions)은 사용법과 함께 저장한다 (추가만)
export class AppNoteRepository extends TableRepository<AppNoteRow, AppNote> {
  /** 웹에 알리는 변경 신호 (사용법 화면이 다시 읽는다) */
  static readonly SIGNAL = 'hub.note';
  protected readonly table = appNotes;
  protected readonly noun = '사용법';

  protected toEntity(row: AppNoteRow): AppNote {
    return AppNote.restore(row);
  }

  /** 자리의 사용법을 잠근다. 아직 없으면 null */
  async lockPlace(spaceId: string, place: AppPlace): Promise<AppNote | null> {
    const { os, app, site } = place;
    return this.findOne({ space_id: spaceId, os, app, site }, { lock: true });
  }

  /** 마지막 판 번호와 since 뒤에 큐가 쌓은 판 수 */
  async revisionsOf(noteId: string, since: Date): Promise<{ last: number; today: number }> {
    const [row] = await this.sql<{ last: number; today: number }[]>`
      SELECT coalesce(max(revision), 0)::int AS last,
        count(*) FILTER (WHERE created_at >= ${since} AND by = 'moda')::int AS today
      FROM hub.app_note_revisions WHERE note_id = ${noteId}`;
    return row ?? { last: 0, today: 0 };
  }

  async hasRevision(noteId: string, revision: number): Promise<boolean> {
    const rows = await this.sql`
      SELECT 1 FROM hub.app_note_revisions WHERE note_id = ${noteId} AND revision = ${revision}`;
    return rows.length > 0;
  }

  async countOf(spaceId: string): Promise<number> {
    const [row] = await this.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM hub.app_notes WHERE space_id = ${spaceId}`;
    return row?.n ?? 0;
  }

  protected override async saveParts(note: AppNote): Promise<void> {
    for (const r of note.pullRevisions())
      await this.sql`
        INSERT INTO hub.app_note_revisions (note_id, revision, lines, by, note, created_at)
        VALUES (${r.note_id}, ${r.revision}, ${[...r.lines]}, ${r.by}, ${r.note ?? ''},
          ${r.created_at ?? new Date()})`;
    await ChangeSignal.send(this.sql, [
      new ChangeSignal(note.spaceId, AppNoteRepository.SIGNAL, note.id),
    ]);
  }
}
