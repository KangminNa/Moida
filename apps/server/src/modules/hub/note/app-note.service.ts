import { Injectable } from '@nestjs/common';
import {
  Actor,
  Conflict,
  Database,
  EntityService,
  Forbidden,
  InvalidRequest,
  NotFound,
  RuleViolation,
  type Sql,
} from '../../platform';
import { HubRepository } from '../computer/hub.repository';
import type { AppNoteQueueKind } from '../hub.tables';
import { HubLinks } from '../link/hub-links';
import { AppFeature, type FeatureText } from './app-feature';
import { AppFeatureQuery } from './app-feature.query';
import { AppFeatureRepository } from './app-feature.repository';
import { AppNote } from './app-note';
import type {
  AppNoteAnswerInput,
  AppNoteEditInput,
  AppNoteStateInput,
  AppTrailInput,
} from './app-note.input';
import { AppNoteQuery } from './app-note.query';
import { AppNoteRepository } from './app-note.repository';
import { AppNoteAnswerView, type AppNoteTakeView, type AppNoteView } from './app-note.view';
import { AppPlacePolicy } from './app-place.policy';
import { AppTrail, type TrailEnd } from './app-trail';
import { AppTrailRepository } from './app-trail.repository';
import { AppWordsPolicy } from './app-words.policy';

const DAY_MS = 24 * 60 * 60 * 1000;

// 앱별 사용법 쓰기 (V3b 2026-12-22, docs/허브.md 5r장).
// 앱이 일의 자취를 보내면 세고 큐에 세운다. 서버 러너가 하나씩 꺼내 정리한 글을 새 판으로 남긴다. 사람은 웹에서 고친다.
// 기능 카드(V5c, 5z-2장)도 같은 큐의 같은 답에서 나와 여기서 함께 남긴다
@Injectable()
export class AppNoteService extends EntityService<AppNote> {
  constructor(
    db: Database,
    private readonly notes: AppNoteQuery,
    private readonly features: AppFeatureQuery,
    private readonly links: HubLinks,
  ) {
    super(db);
  }

  protected store(tx: Sql): AppNoteRepository {
    return new AppNoteRepository(tx);
  }

  /** 앱이 화면을 보며 하는 일 하나를 끝냈다 (app.trail). 같은 일은 한 번만 센다 */
  async ended(actor: Actor, hubId: string, input: AppTrailInput): Promise<void> {
    actor.assertCan(Actor.HUB);
    const spaceId = actor.requireSpace();
    const changed = await this.transaction(async (tx) => {
      const hub = await new HubRepository(tx).load(spaceId, hubId);
      // 정리는 관리자의 구독으로 한다: 팀원의 컴퓨터에서 한 일은 큐에 세우지 않는다 (O5a)
      if (hub.ownerId !== null) return false;
      const trails = new AppTrailRepository(tx);
      if (await trails.hasScript(input.end.scriptId)) return false;
      const place = AppPlacePolicy.of(hub.os, input.app, input.site);
      const store = this.store(tx);
      const now = new Date();
      const note = await store.lockPlace(spaceId, place);
      const { feature: name, featureRevision } = input.end;
      const cards = new AppFeatureRepository(tx);
      const card = featureRevision === null ? null : await cards.lockName(spaceId, place, name);
      const was = [note?.live, card?.live];
      const shook = note?.count(input.end.ok, input.end.noteRevision, now) ?? false;
      const cardShook = card?.count(input.end.ok, featureRevision ?? 0, now) ?? false;
      if (note) await store.save(note);
      if (card) await cards.save(card);
      const tried = await trails.newSince(spaceId, place, new Date(now.getTime() - DAY_MS));
      const kind = AppNoteService.kindOf(input.end, note, shook || cardShook, tried);
      await trails.save(AppTrail.note(spaceId, hubId, place, input.end, kind, now));
      return was[0] !== note?.live || was[1] !== card?.live;
    });
    if (changed) await this.push(spaceId);
  }

  /** 서버 러너가 하나를 꺼낸다 (공간마다 하나씩). 없으면 item null */
  async take(actor: Actor): Promise<AppNoteTakeView> {
    AppNoteService.assertServer(actor);
    const spaceId = actor.requireSpace();
    const taken = await this.transaction(async (tx) => {
      const trails = new AppTrailRepository(tx);
      const now = new Date();
      for (const old of await trails.stale(spaceId, new Date(now.getTime() - AppTrail.STALE_MS))) {
        old.requeue();
        await trails.save(old);
      }
      const next = await trails.next(spaceId);
      if (!next) return null;
      next.take(now);
      await trails.save(next);
      return next.id;
    });
    return this.notes.takeOf(actor, taken);
  }

  /** 꺼낸 것의 답 (모델의 글 그대로). 모양이 틀리거나 규칙에 막히면 그 까닭으로 skipped */
  async answer(actor: Actor, input: AppNoteAnswerInput): Promise<AppNoteAnswerView> {
    AppNoteService.assertServer(actor);
    const spaceId = actor.requireSpace();
    const answered = await this.transaction(async (tx) => {
      const trails = new AppTrailRepository(tx);
      const item = await trails.lock(spaceId, input.id);
      const now = new Date();
      const skip = async (note: string) => {
        item.skipped(note, now);
        await trails.save(item);
        return new AppNoteAnswerView('skipped', note.slice(0, 500), null, []);
      };
      try {
        const { lines, features, note } = input.decide();
        if (lines === null && features.length === 0) return await skip(note);
        const goal = await trails.goalOf(item.scriptId);
        const barred: string[] = [];
        // 하나가 규칙에 막혀도 나머지는 남긴다. 막힌 것은 저장하기 전에 멈춘다
        const one = async <T>(texts: readonly string[], save: () => Promise<T>) => {
          try {
            AppWordsPolicy.assertClean(goal, item.labels, texts);
            return await save();
          } catch (error) {
            if (!(error instanceof RuleViolation)) throw error;
            barred.push(error.message);
            return null;
          }
        };
        const revision =
          lines && (await one(lines, () => this.keep(tx, spaceId, item, lines, note, now)));
        const kept: string[] = [];
        for (const f of features) {
          const texts = [f.name, f.when, f.done, ...f.steps];
          const name = await one(texts, () => this.keepFeature(tx, spaceId, item, f, note, now));
          if (name !== null) kept.push(name);
        }
        const why = barred.length > 0 ? `규칙에 막힘: ${barred.join(' / ')}` : '';
        if (revision === null && kept.length === 0) return await skip(why);
        const said = [note, why].filter(Boolean).join(' · ').slice(0, 500);
        item.kept(revision, said, now);
        await trails.save(item);
        return new AppNoteAnswerView('done', said, revision, kept);
      } catch (error) {
        if (error instanceof InvalidRequest) return skip(`답의 모양이 틀림: ${error.message}`);
        throw error;
      }
    });
    if (answered.state === 'done') await this.push(spaceId);
    return answered;
  }

  /** 사람이 글을 고친다: 새 판을 쌓고 그 판으로 고정한다. 보고 있던 판이 그사이 바뀌었으면 409 */
  async edit(actor: Actor, input: AppNoteEditInput): Promise<AppNoteView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    await this.transaction(async (tx) => {
      const store = this.store(tx);
      const note = await store.lock(spaceId, input.id);
      if (note.revision !== input.revision)
        throw new Conflict('그사이 사용법이 바뀌었어요. 지금 글을 보고 다시 저장해 주세요').because(
          'revision_changed',
        );
      const now = new Date();
      const { last } = await store.revisionsOf(note.id, now);
      note.revise(input.lines, 'human', '', last, 0, now);
      await store.save(note);
    });
    await this.push(spaceId);
    return this.notes.viewOf(actor, input.id);
  }

  /** 사람의 끄기 · 켜기 · 판 고르기 · 고정 풀기. 지우기는 없다 (원칙 2) */
  async setState(actor: Actor, input: AppNoteStateInput): Promise<AppNoteView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    await this.transaction(async (tx) => {
      const store = this.store(tx);
      const note = await store.lock(spaceId, input.id);
      const now = new Date();
      if (input.on !== null) note.turn(input.on, now);
      if (input.pick === null) note.unpin(now);
      else if (input.pick !== undefined) {
        if (!(await store.hasRevision(note.id, input.pick)))
          throw new NotFound(`없는 버전이에요: ${input.pick}`);
        note.pick(input.pick, now);
      }
      await store.save(note);
    });
    await this.push(spaceId);
    return this.notes.viewOf(actor, input.id);
  }

  /** 정리한 글을 새 사용법이나 새 판으로. 판 번호를 돌려준다 */
  private async keep(
    tx: Sql,
    spaceId: string,
    item: AppTrail,
    lines: readonly string[],
    why: string,
    now: Date,
  ): Promise<number> {
    const store = this.store(tx);
    const note = await store.lockPlace(spaceId, item.place);
    if (!note) {
      if ((await store.countOf(spaceId)) >= AppNote.MAX)
        throw new RuleViolation(`사용법은 ${AppNote.MAX}개까지예요`).because('note_limit');
      await store.save(AppNote.open(spaceId, item.place, lines, why, now));
      return 1;
    }
    const day = new Date(now.getTime() - DAY_MS);
    const { last, today } = await store.revisionsOf(note.id, day);
    note.revise(lines, 'moda', why, last, today, now);
    await store.save(note);
    return last + 1;
  }

  /** 정리한 기능 카드를 새 카드나 새 판으로. 이름을 돌려준다 */
  private async keepFeature(
    tx: Sql,
    spaceId: string,
    item: AppTrail,
    text: { readonly name: string } & FeatureText,
    note: string,
    now: Date,
  ): Promise<string> {
    const cards = new AppFeatureRepository(tx);
    const name = AppFeature.nameOf(text.name);
    const from = { by: 'moda', note, scriptId: item.scriptId } as const;
    const card = await cards.lockName(spaceId, item.place, name);
    if (card) {
      const { last, today } = await cards.revisionsOf(card.id, new Date(now.getTime() - DAY_MS));
      card.revise(text, from, last, today, now);
      await cards.save(card);
      return name;
    }
    const { all, here } = await cards.countOf(spaceId, item.place);
    if (all >= AppFeature.MAX || here >= AppFeature.PLACE_MAX)
      throw new RuleViolation('기능 카드가 한도까지 찼어요').because('feature_limit');
    await cards.save(AppFeature.open(spaceId, item.place, name, text, from, now));
    return name;
  }

  /** 바뀐 뒤 연결된 컴퓨터마다 다시 보낸다 (트랜잭션 밖, 이 서버 프로세스의 연결만) */
  private async push(spaceId: string): Promise<void> {
    for (const [hubId, view] of await this.notes.allHubNotes(spaceId))
      if (this.links.online(hubId)) this.links.send(hubId, 'notes', view.toJSON());
    for (const [hubId, view] of await this.features.allHubFeatures(spaceId))
      this.links.sendFeatures(hubId, view.toJSON());
  }

  private static kindOf(
    end: TrailEnd,
    note: AppNote | null,
    shook: boolean,
    tried: number,
  ): AppNoteQueueKind {
    const learn = !note?.disabled && end.trail.length > 0;
    if (!end.ok) return shook && learn ? 'broken' : 'failed';
    if (!learn) return 'used';
    if (end.stuck) return 'recovered';
    // 카드를 고르지 않고 해낸 일은 새 기능일 수 있다 (V5c)
    const fresh = end.featureRevision === null && tried < AppTrail.NEW_PER_DAY;
    return fresh && end.turns >= AppTrail.TURNS_MIN ? 'new' : 'used';
  }

  private static assertServer(actor: Actor): void {
    if (!actor.onServer()) throw new Forbidden('server', '서버 러너만 할 수 있어요');
  }
}
