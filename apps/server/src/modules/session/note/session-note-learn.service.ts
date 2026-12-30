import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseService,
  Database,
  Forbidden,
  InvalidRequest,
  SensitivePolicy,
} from '../../platform';
import { SessionNote } from './session-note';
import { SessionNotePolicy } from './session-note.policy';
import { SessionNoteQuery } from './session-note.query';
import { SessionNoteRepository } from './session-note.repository';
import { SessionNoteAnswerView, SessionNoteTakeView } from './session-note.view';
import type {
  NoteAnswer,
  SessionNoteAnswerInput,
  SessionNoteTakeInput,
} from './session-note-answer.input';
import { SessionNoteAskPolicy } from './session-note-ask.policy';
import { SessionNoteReadRepository } from './session-note-read.repository';
import { SessionNoteTurnsQuery } from './session-note-turns.query';

/**
 * 조용해진 세션의 결론을 뽑는 큐 (docs/세션.md 13장). 서버 러너만 부른다: 하나를 꺼내 빠른 모델에 한 번 묻고
 * 답 글을 그대로 돌려준다. 근거가 맞는지는 서버가 본다 (서버에는 AI가 없다)
 */
@Injectable()
export class SessionNoteLearnService extends BaseService {
  private static readonly LOOK = 30;

  constructor(
    db: Database,
    private readonly turns: SessionNoteTurnsQuery,
    private readonly notes: SessionNoteQuery,
    private readonly sensitive: SensitivePolicy,
  ) {
    super(db);
  }

  async take(actor: Actor, _input: SessionNoteTakeInput): Promise<SessionNoteTakeView> {
    const spaceId = SessionNoteLearnService.server(actor);
    const now = new Date();
    const ready = await this.transaction((tx) =>
      new SessionNoteReadRepository(tx).ready(spaceId, now),
    );
    if (!ready) return new SessionNoteTakeView(null);
    for (const id of await this.turns.due(spaceId, now, SessionNoteLearnService.LOOK)) {
      const found = await this.turns.of(spaceId, id);
      if (!found) continue;
      const known = await this.notes.known(spaceId, id);
      const item = await this.transaction(async (tx) => {
        const reads = new SessionNoteReadRepository(tx);
        const read = await reads.lockOrOpen(spaceId, id, now);
        const asked = SessionNoteAskPolicy.of(found.turns, read.toN, known);
        if (asked) read.take({ toN: asked.toN, notes: known.map((k) => k.id) }, now);
        else read.done(Math.max(read.toN, found.lastN), now);
        await reads.save(read);
        return asked && { id, ask: asked.text };
      });
      if (item) return new SessionNoteTakeView(item);
    }
    return new SessionNoteTakeView(null);
  }

  async answer(actor: Actor, input: SessionNoteAnswerInput): Promise<SessionNoteAnswerView> {
    const spaceId = SessionNoteLearnService.server(actor);
    const found = await this.turns.of(spaceId, input.id);
    const answer = SessionNoteLearnService.read(input);
    return this.transaction(async (tx) => {
      const now = new Date();
      const reads = new SessionNoteReadRepository(tx);
      const read = await reads.lock(spaceId, input.id);
      const { toN, notes: given } = read.given;
      if (answer === null || found === null) {
        read.failed(now);
        await reads.save(read);
        return new SessionNoteAnswerView(0, 0, 0);
      }
      const shown = found.turns.filter((t) => t.n <= toN);
      const repo = new SessionNoteRepository(tx);
      const known = await repo.lockAll(spaceId, given);
      const texts = new Set([...known.values()].map((n) => n.text));
      let added = 0;
      for (const line of answer.lines) {
        const kept = SessionNotePolicy.settle(line, shown, read.toN);
        const text = kept && this.sensitive.hide(kept.text);
        if (!kept || !text || texts.has(text)) continue;
        texts.add(text);
        await repo.save(SessionNote.of(spaceId, input.id, { ...kept, text }, now));
        added++;
      }
      let ended = 0;
      for (const at of answer.ends) {
        const old = known.get(given[at] ?? '');
        if (!old?.ended(now)) continue;
        await repo.save(old);
        ended++;
      }
      read.done(toN, now);
      await reads.save(read);
      return new SessionNoteAnswerView(added, answer.lines.length - added, ended);
    });
  }

  /** 모델이 풀지 못했거나 읽을 수 없는 글이면 null */
  private static read(input: SessionNoteAnswerInput): NoteAnswer | null {
    if (input.error !== null) return null;
    try {
      return input.answer;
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
