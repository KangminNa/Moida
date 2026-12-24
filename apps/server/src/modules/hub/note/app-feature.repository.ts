import { ChangeSignal, TableRepository } from '../../platform';
import { appFeatures } from '../hub.schema';
import type { AppFeatureRow } from '../hub.tables';
import { AppFeature } from './app-feature';
import { AppNoteRepository } from './app-note.repository';
import type { AppPlace } from './app-place.policy';

// hub.app_features ↔ AppFeature. 판(hub.app_feature_revisions)은 카드와 함께 저장한다 (추가만)
export class AppFeatureRepository extends TableRepository<AppFeatureRow, AppFeature> {
  protected readonly table = appFeatures;
  protected readonly noun = '기능';

  protected toEntity(row: AppFeatureRow): AppFeature {
    return AppFeature.restore(row);
  }

  /** 자리의 기능 하나를 이름으로 잠근다. 아직 없으면 null */
  async lockName(spaceId: string, place: AppPlace, name: string): Promise<AppFeature | null> {
    const { os, app, site } = place;
    return this.findOne({ space_id: spaceId, os, app, site, name }, { lock: true });
  }

  async revisionsOf(featureId: string, since: Date): Promise<{ last: number; today: number }> {
    const [row] = await this.sql<{ last: number; today: number }[]>`
      SELECT coalesce(max(revision), 0)::int AS last,
        count(*) FILTER (WHERE created_at >= ${since} AND by = 'moda')::int AS today
      FROM hub.app_feature_revisions WHERE feature_id = ${featureId}`;
    return row ?? { last: 0, today: 0 };
  }

  async hasRevision(featureId: string, revision: number): Promise<boolean> {
    const rows = await this.sql`
      SELECT 1 FROM hub.app_feature_revisions
      WHERE feature_id = ${featureId} AND revision = ${revision}`;
    return rows.length > 0;
  }

  /** 공간의 카드 수와 그 자리의 카드 수 */
  async countOf(spaceId: string, place: AppPlace): Promise<{ all: number; here: number }> {
    const [row] = await this.sql<{ all: number; here: number }[]>`
      SELECT count(*)::int AS all, count(*) FILTER (WHERE os = ${place.os} AND app = ${place.app}
        AND site = ${place.site})::int AS here
      FROM hub.app_features WHERE space_id = ${spaceId}`;
    return row ?? { all: 0, here: 0 };
  }

  protected override async saveParts(feature: AppFeature): Promise<void> {
    for (const r of feature.pullRevisions())
      await this.sql`
        INSERT INTO hub.app_feature_revisions
          (feature_id, revision, use_when, steps, done_when, by, note, from_script_id, created_at)
        VALUES (${r.feature_id}, ${r.revision}, ${r.use_when}, ${[...r.steps]}, ${r.done_when},
          ${r.by}, ${r.note ?? ''}, ${r.from_script_id ?? null}, ${r.created_at ?? new Date()})`;
    await ChangeSignal.send(this.sql, [
      new ChangeSignal(feature.spaceId, AppNoteRepository.SIGNAL, feature.id),
    ]);
  }
}
