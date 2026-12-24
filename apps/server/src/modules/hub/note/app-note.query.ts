import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { Actor, BaseQuery, Forbidden, NotFound } from '../../platform';
import type { AppNoteQueueRow, AppNoteRevisionRow, HubRow } from '../hub.tables';
import { AppNote } from './app-note';
import {
  type AppNoteLine,
  AppNoteListView,
  AppNoteRevisionsView,
  AppNoteTakeView,
  AppNoteView,
  HubNotesView,
  type TakenFeature,
} from './app-note.view';

// 앱별 사용법 읽기 (V3b 2026-12-22, docs/허브.md 5r장). 관리자는 공간의 것을, 컴퓨터는 그 OS의 앱과 모든 사이트의 것을
@Injectable()
export class AppNoteQuery extends BaseQuery {
  async list(actor: Actor): Promise<AppNoteListView> {
    actor.assertOwner();
    return new AppNoteListView(await this.linesOf(actor.requireSpace()));
  }

  async viewOf(actor: Actor, id: string): Promise<AppNoteView> {
    actor.assertOwner();
    const [line] = await this.linesOf(actor.requireSpace(), id);
    if (!line) throw new NotFound('없는 사용법이에요');
    return new AppNoteView(line);
  }

  async revisions(actor: Actor, id: string): Promise<AppNoteRevisionsView> {
    actor.assertOwner();
    const rows = await this.sql<AppNoteRevisionRow[]>`
      SELECT r.* FROM hub.app_note_revisions r JOIN hub.app_notes n ON n.id = r.note_id
      WHERE n.id = ${id} AND n.space_id = ${actor.requireSpace()} ORDER BY r.revision DESC`;
    if (rows.length === 0) throw new NotFound('없는 사용법이에요');
    return new AppNoteRevisionsView(rows);
  }

  /** 컴퓨터 하나에 보낼 것. 앱은 자기 것만 */
  async hubNotes(actor: Actor, hubId: string): Promise<HubNotesView> {
    const spaceId = actor.requireSpace();
    const [hub] = await this.sql<HubRow[]>`
      SELECT * FROM hub.hubs WHERE id = ${hubId} AND space_id = ${spaceId}`;
    if (!hub) throw new NotFound('허브를 찾을 수 없어요');
    const own = actor.kind === 'device' && actor.can(Actor.HUB) && hub.device_id === actor.id;
    if (!own) throw new Forbidden(Actor.HUB);
    return AppNoteQuery.notesFor(hub, await this.linesOf(spaceId));
  }

  /** 공간의 컴퓨터마다 보낼 것 (사용법이 바뀐 뒤) */
  async allHubNotes(spaceId: string): Promise<Map<string, HubNotesView>> {
    const hubs = await this.sql<HubRow[]>`SELECT * FROM hub.hubs WHERE space_id = ${spaceId}`;
    const lines = await this.linesOf(spaceId);
    return new Map(hubs.map((h) => [h.id, AppNoteQuery.notesFor(h, lines)]));
  }

  /** 꺼낸 것을 모델에 줄 모양으로 */
  async takeOf(actor: Actor, id: string | null): Promise<AppNoteTakeView> {
    if (!actor.onServer()) throw new Forbidden('server', '서버 러너만 할 수 있어요');
    if (id === null) return new AppNoteTakeView(null);
    const spaceId = actor.requireSpace();
    const [item] = await this.sql<AppNoteQueueRow[]>`
      SELECT * FROM hub.app_note_queue WHERE id = ${id} AND space_id = ${spaceId}`;
    if (!item) return new AppNoteTakeView(null);
    const [now] = await this.sql<{ lines: string[] }[]>`
      SELECT r.lines FROM hub.app_notes n
      JOIN hub.app_note_revisions r ON r.note_id = n.id AND r.revision = n.revision
      WHERE n.space_id = ${spaceId} AND n.os = ${item.os} AND n.app = ${item.app}
        AND n.site = ${item.site}`;
    const features = await this.sql<TakenFeature[]>`
      SELECT f.name, f.disabled, r.use_when AS when, r.steps, r.done_when AS done
      FROM hub.app_features f
      JOIN hub.app_feature_revisions r ON r.feature_id = f.id AND r.revision = f.revision
      WHERE f.space_id = ${spaceId} AND f.os = ${item.os} AND f.app = ${item.app}
        AND f.site = ${item.site} ORDER BY f.name`;
    const [script] = await this.sql<{ goal: string }[]>`
      SELECT coalesce(script #>> '{steps,0,args,goal}', goal) AS goal
      FROM hub.scripts WHERE id = ${item.script_id} AND space_id = ${spaceId}`;
    return new AppNoteTakeView(item, now ?? null, features, script?.goal ?? null);
  }

  private static notesFor(hub: HubRow, lines: readonly AppNoteLine[]): HubNotesView {
    const fit = lines.filter((l) => AppNote.usable(l) && (l.site !== '' || l.os === hub.os));
    const version = createHash('sha256')
      .update(JSON.stringify(fit.map((l) => [l.app, l.site, l.revision, l.lines])))
      .digest('hex')
      .slice(0, 16);
    return new HubNotesView(version, fit);
  }

  /** 지금 판의 글과, 사용법을 보고 한 일 · 없이 한 일의 평균까지. 앱 · 사이트 이름 차례 */
  private linesOf(spaceId: string, id?: string): Promise<AppNoteLine[]> {
    return this.sql<AppNoteLine[]>`
      SELECT n.*, r.lines, r.by, e.*,
        (SELECT count(*)::int FROM hub.app_note_revisions x
          WHERE x.note_id = n.id AND x.revision > n.revision) AS newer
      FROM hub.app_notes n
      JOIN hub.app_note_revisions r ON r.note_id = n.id AND r.revision = n.revision
      CROSS JOIN LATERAL (
        SELECT count(*) FILTER (WHERE q.note_revision IS NOT NULL)::int AS with_runs,
          round(avg(q.turns) FILTER (WHERE q.note_revision IS NOT NULL), 1)::float8 AS with_turns,
          round(avg(q.ms) FILTER (WHERE q.note_revision IS NOT NULL))::float8 AS with_ms,
          count(*) FILTER (WHERE q.note_revision IS NULL)::int AS without_runs,
          round(avg(q.turns) FILTER (WHERE q.note_revision IS NULL), 1)::float8 AS without_turns,
          round(avg(q.ms) FILTER (WHERE q.note_revision IS NULL))::float8 AS without_ms
        FROM hub.app_note_queue q
        WHERE q.space_id = n.space_id AND q.os = n.os AND q.app = n.app AND q.site = n.site
          AND q.kind NOT IN ('failed', 'broken')
      ) e
      WHERE n.space_id = ${spaceId} ${id === undefined ? this.sql`` : this.sql`AND n.id = ${id}`}
      ORDER BY n.app || n.site, n.os`;
  }
}
