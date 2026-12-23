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

// 앱별 사용법 쓰기 (V3b 2026-12-22, docs/허브.md 5r장).
// 앱이 일의 자취를 보내면 세고 큐에 세운다. 서버 러너가 하나씩 꺼내 정리한 글을 새 판으로 남긴다. 사람은 웹에서 고친다
@Injectable()
export class AppNoteService extends EntityService<AppNote> {
  constructor(
    db: Database,
    private readonly notes: AppNoteQuery,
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
      const was = note?.live ?? false;
      const shook = note?.count(input.end.ok, input.end.noteRevision, now) ?? false;
      if (note) await store.save(note);
      const since = new Date(now.getTime() - AppTrail.NEW_EVERY_MS);
      const tried = await trails.triedNew(spaceId, place, since);
      const kind = AppNoteService.kindOf(input.end, note, shook, tried);
      await trails.save(AppTrail.note(spaceId, hubId, place, input.end, kind, now));
      return was !== (note?.live ?? false);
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
        return new AppNoteAnswerView('skipped', note.slice(0, 500), null);
      };
      try {
        const { lines, note } = input.decide();
        if (lines === null) return await skip(note);
        const revision = await this.keep(tx, spaceId, item, lines, note, now);
        item.kept(revision, note, now);
        await trails.save(item);
        return new AppNoteAnswerView('done', note, revision);
      } catch (error) {
        if (error instanceof InvalidRequest) return skip(`답의 모양이 틀림: ${error.message}`);
        if (error instanceof RuleViolation && error.why !== 'not_working')
          return skip(`규칙에 막힘: ${error.message}`);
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
    const day = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const { last, today } = await store.revisionsOf(note.id, day);
    note.revise(lines, 'moda', why, last, today, now);
    await store.save(note);
    return last + 1;
  }

  /** 바뀐 뒤 연결된 컴퓨터마다 다시 보낸다 (트랜잭션 밖, 이 서버 프로세스의 연결만) */
  private async push(spaceId: string): Promise<void> {
    for (const [hubId, view] of await this.notes.allHubNotes(spaceId))
      if (this.links.online(hubId)) this.links.send(hubId, 'notes', view.toJSON());
  }

  private static kindOf(
    end: TrailEnd,
    note: AppNote | null,
    shook: boolean,
    tried: boolean,
  ): AppNoteQueueKind {
    const learn = !note?.disabled && end.trail.length > 0;
    if (!end.ok) return shook && learn ? 'broken' : 'failed';
    if (!learn) return 'used';
    if (end.stuck) return 'recovered';
    const missing = !note?.live;
    return missing && !tried && end.turns >= AppTrail.TURNS_MIN ? 'new' : 'used';
  }

  private static assertServer(actor: Actor): void {
    if (!actor.onServer()) throw new Forbidden('server', '서버 러너만 할 수 있어요');
  }
}
