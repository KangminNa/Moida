import { Injectable } from '@nestjs/common';
import { type Actor, Conflict, Database, EntityService, NotFound, type Sql } from '../../platform';
import { HubLinks } from '../link/hub-links';
import type { AppFeature } from './app-feature';
import type { AppFeatureEditInput } from './app-feature.input';
import { AppFeatureQuery } from './app-feature.query';
import { AppFeatureRepository } from './app-feature.repository';
import type { AppFeatureView } from './app-feature.view';
import type { AppNoteStateInput } from './app-note.input';

// 사람이 기능 카드를 고친다 (V5c 2026-12-24, docs/허브.md 5z-2장).
// 일에서 배운 새 카드 · 새 판은 사용법과 한 큐라 AppNoteService.answer가 남긴다
@Injectable()
export class AppFeatureService extends EntityService<AppFeature> {
  constructor(
    db: Database,
    private readonly features: AppFeatureQuery,
    private readonly links: HubLinks,
  ) {
    super(db);
  }

  protected store(tx: Sql): AppFeatureRepository {
    return new AppFeatureRepository(tx);
  }

  /** 새 판을 쌓고 그 판으로 고정한다. 보고 있던 판이 그사이 바뀌었으면 409 */
  async edit(actor: Actor, input: AppFeatureEditInput): Promise<AppFeatureView> {
    actor.assertOwner();
    return this.touch(actor, input.id, async (feature, store, now) => {
      if (feature.revision !== input.revision)
        throw new Conflict('그사이 카드가 바뀌었어요. 지금 글을 보고 다시 저장해 주세요').because(
          'revision_changed',
        );
      const { last } = await store.revisionsOf(feature.id, now);
      feature.revise(input.text, { by: 'human', note: '', scriptId: null }, last, 0, now);
    });
  }

  /** 끄기 · 켜기 · 판 고르기 · 고정 풀기. 지우기는 없다 (원칙 2) */
  async setState(actor: Actor, input: AppNoteStateInput): Promise<AppFeatureView> {
    actor.assertOwner();
    return this.touch(actor, input.id, async (feature, store, now) => {
      if (input.on !== null) feature.turn(input.on, now);
      if (input.pick === null) feature.unpin(now);
      else if (input.pick !== undefined) {
        if (!(await store.hasRevision(feature.id, input.pick)))
          throw new NotFound(`없는 버전이에요: ${input.pick}`);
        feature.pick(input.pick, now);
      }
    });
  }

  private async touch(
    actor: Actor,
    id: string,
    how: (feature: AppFeature, store: AppFeatureRepository, now: Date) => Promise<void>,
  ): Promise<AppFeatureView> {
    const spaceId = actor.requireSpace();
    await this.transaction(async (tx) => {
      const store = this.store(tx);
      const feature = await store.lock(spaceId, id);
      await how(feature, store, new Date());
      await store.save(feature);
    });
    for (const [hubId, view] of await this.features.allHubFeatures(spaceId))
      this.links.sendFeatures(hubId, view.toJSON());
    return this.features.viewOf(actor, id);
  }
}
