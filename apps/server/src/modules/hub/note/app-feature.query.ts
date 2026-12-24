import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { Actor, BaseQuery, Forbidden, NotFound } from '../../platform';
import type { HubRow } from '../hub.tables';
import {
  type AppFeatureLine,
  AppFeatureListView,
  type AppFeatureRevisionLine,
  AppFeatureRevisionsView,
  AppFeatureView,
  HubFeaturesView,
} from './app-feature.view';
import { AppNote } from './app-note';

// 기능 카드 읽기 (V5c 2026-12-24, docs/허브.md 5z-2장). 누가 무엇을 보는지는 AppNoteQuery와 같다
@Injectable()
export class AppFeatureQuery extends BaseQuery {
  async list(actor: Actor): Promise<AppFeatureListView> {
    actor.assertOwner();
    return new AppFeatureListView(await this.linesOf(actor.requireSpace()));
  }

  async viewOf(actor: Actor, id: string): Promise<AppFeatureView> {
    actor.assertOwner();
    const [line] = await this.linesOf(actor.requireSpace(), id);
    if (!line) throw new NotFound('없는 기능이에요');
    return new AppFeatureView(line);
  }

  async revisions(actor: Actor, id: string): Promise<AppFeatureRevisionsView> {
    actor.assertOwner();
    const rows = await this.sql<AppFeatureRevisionLine[]>`
      SELECT r.*, s.goal, s.task_id FROM hub.app_feature_revisions r
      JOIN hub.app_features f ON f.id = r.feature_id
      LEFT JOIN hub.scripts s ON s.id = r.from_script_id AND s.space_id = f.space_id
      WHERE f.id = ${id} AND f.space_id = ${actor.requireSpace()} ORDER BY r.revision DESC`;
    if (rows.length === 0) throw new NotFound('없는 기능이에요');
    return new AppFeatureRevisionsView(rows);
  }

  /** 컴퓨터 하나에 보낼 것. 앱은 자기 것만 */
  async hubFeatures(actor: Actor, hubId: string): Promise<HubFeaturesView> {
    const spaceId = actor.requireSpace();
    const [hub] = await this.sql<HubRow[]>`
      SELECT * FROM hub.hubs WHERE id = ${hubId} AND space_id = ${spaceId}`;
    if (!hub) throw new NotFound('허브를 찾을 수 없어요');
    const own = actor.kind === 'device' && actor.can(Actor.HUB) && hub.device_id === actor.id;
    if (!own) throw new Forbidden(Actor.HUB);
    return AppFeatureQuery.featuresFor(hub, await this.linesOf(spaceId));
  }

  /** 공간의 컴퓨터마다 보낼 것 (카드가 바뀐 뒤) */
  async allHubFeatures(spaceId: string): Promise<Map<string, HubFeaturesView>> {
    const hubs = await this.sql<HubRow[]>`SELECT * FROM hub.hubs WHERE space_id = ${spaceId}`;
    const lines = await this.linesOf(spaceId);
    return new Map(hubs.map((h) => [h.id, AppFeatureQuery.featuresFor(h, lines)]));
  }

  private static featuresFor(hub: HubRow, lines: readonly AppFeatureLine[]): HubFeaturesView {
    const fit = lines.filter((l) => AppNote.usable(l) && (l.site !== '' || l.os === hub.os));
    const version = createHash('sha256')
      .update(JSON.stringify(fit.map((l) => [l.app, l.site, l.name, l.revision])))
      .digest('hex')
      .slice(0, 16);
    return new HubFeaturesView(version, fit);
  }

  /** 지금 판의 글까지. 앱 · 사이트마다 많이 쓴 것부터 (앱은 이 차례로 자리가 되는 만큼 준다) */
  private linesOf(spaceId: string, id?: string): Promise<AppFeatureLine[]> {
    return this.sql<AppFeatureLine[]>`
      SELECT f.*, r.use_when, r.steps, r.done_when, r.by,
        (SELECT count(*)::int FROM hub.app_feature_revisions x
          WHERE x.feature_id = f.id AND x.revision > f.revision) AS newer
      FROM hub.app_features f
      JOIN hub.app_feature_revisions r ON r.feature_id = f.id AND r.revision = f.revision
      WHERE f.space_id = ${spaceId} ${id === undefined ? this.sql`` : this.sql`AND f.id = ${id}`}
      ORDER BY f.app || f.site, f.os, f.uses - f.fails DESC, f.name`;
  }
}
