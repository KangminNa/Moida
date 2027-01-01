import { Injectable } from '@nestjs/common';
import { type Actor, BaseService, Database, Forbidden, InvalidRequest } from '../../platform';
import { SessionNoteRepository } from '../note/session-note.repository';
import { type LeftFound, SessionLeftPolicy } from './session-left.policy';
import { SessionLeftQuery } from './session-left.query';
import { SessionLeftAnswerView, SessionLeftTakeView } from './session-left.view';
import type { SessionLeftAnswerInput, SessionLeftTakeInput } from './session-left-answer.input';
import { SessionLeftAskPolicy } from './session-left-ask.policy';
import { SessionLeftReadRepository } from './session-left-read.repository';

/**
 * 다른 세션에서 끝난 "남음"을 끄는 큐 (docs/세션.md 13c장). 서버 러너만 부른다: 세션 하나를 꺼내 빠른 모델에 한 번 묻고
 * 답 글을 그대로 돌려준다. 근거가 그 회차에 있는지는 서버가 본다 (서버에는 AI가 없다)
 */
@Injectable()
export class SessionLeftService extends BaseService {
  private static readonly LOOK = 30;

  constructor(
    db: Database,
    private readonly query: SessionLeftQuery,
  ) {
    super(db);
  }

  async take(actor: Actor, _input: SessionLeftTakeInput): Promise<SessionLeftTakeView> {
    const spaceId = SessionLeftService.server(actor);
    const now = new Date();
    const ready = await this.transaction((tx) =>
      new SessionLeftReadRepository(tx).ready(spaceId, now),
    );
    if (!ready) return new SessionLeftTakeView(null);
    for (const id of await this.query.due(spaceId, now, SessionLeftService.LOOK)) {
      const items = await this.query.items(spaceId, id, now);
      const ask = await this.transaction(async (tx) => {
        const reads = new SessionLeftReadRepository(tx);
        const read = await reads.lockOrOpen(spaceId, id, now);
        const found = await this.query.session(spaceId, id, read.toN);
        if (!found) return null;
        const asked = SessionLeftAskPolicy.of(items, found.turns);
        if (asked) read.take({ toN: found.toN, left: asked.items.map(SessionLeftService.at) }, now);
        else read.done(Math.max(read.toN, found.toN), now);
        await reads.save(read);
        return asked?.text ?? null;
      });
      if (ask) return new SessionLeftTakeView({ id, ask });
    }
    return new SessionLeftTakeView(null);
  }

  async answer(actor: Actor, input: SessionLeftAnswerInput): Promise<SessionLeftAnswerView> {
    const spaceId = SessionLeftService.server(actor);
    const found = await this.query.session(spaceId, input.id, 0);
    const ends = SessionLeftService.read(input);
    return this.transaction(async (tx) => {
      const now = new Date();
      const reads = new SessionLeftReadRepository(tx);
      const read = await reads.lock(spaceId, input.id);
      const { toN, left } = read.given;
      if (ends === null || found === null) {
        read.failed(now);
        await reads.save(read);
        return new SessionLeftAnswerView(0, 0);
      }
      const shown = found.turns.filter((t) => t.n > read.toN && t.n <= toN);
      const repo = new SessionNoteRepository(tx);
      const notes = await repo.lockAll(
        spaceId,
        left.map((l) => l.id),
      );
      let ended = 0;
      for (const end of ends) {
        const item = left[end.at];
        const note = item && notes.get(item.id);
        if (!note || !SessionLeftPolicy.proven(end, new Date(item.at), shown)) continue;
        if (!note.endedIn({ sessionId: input.id, n: end.turn, how: end.how }, now)) continue;
        await repo.save(note);
        ended++;
      }
      read.done(toN, now);
      await reads.save(read);
      return new SessionLeftAnswerView(ended, ends.length - ended);
    });
  }

  private static at(item: { id: string; at: Date }): { id: string; at: string } {
    return { id: item.id, at: item.at.toISOString() };
  }

  /** 모델이 풀지 못했거나 읽을 수 없는 글이면 null */
  private static read(input: SessionLeftAnswerInput): readonly LeftFound[] | null {
    if (input.error !== null) return null;
    try {
      return input.ends;
    } catch (error) {
      if (!(error instanceof InvalidRequest)) throw error;
      return null;
    }
  }

  private static server(actor: Actor): string {
    if (!actor.onServer()) throw new Forbidden('server', '서버 러너만 할 수 있어요');
    return actor.requireSpace();
  }
}
