import { Injectable } from '@nestjs/common';
import { type Actor, BaseService, Database, Idempotency, SensitivePolicy } from '../../platform';
import type { SessionNoteEditInput } from './session-note.input';
import { SessionNoteQuery } from './session-note.query';
import { SessionNoteRepository } from './session-note.repository';
import type { SessionNoteListView } from './session-note.view';

// 사람이 결론을 고치고 켜고 끈다 (docs/세션.md 13장). 사람이 정한 것은 AI가 바꾸지 못한다
@Injectable()
export class SessionNoteService extends BaseService {
  private static readonly EDIT = 'session_note_edit';

  constructor(
    db: Database,
    private readonly notes: SessionNoteQuery,
    private readonly sensitive: SensitivePolicy,
  ) {
    super(db);
  }

  async edit(actor: Actor, id: string, req: SessionNoteEditInput): Promise<SessionNoteListView> {
    const sessionId = await this.notes.assertEditable(actor, id);
    await this.transaction(async (tx) => {
      const once = Idempotency.forActor(tx, actor, req.requestId, SessionNoteService.EDIT);
      if (await once.previous()) return;
      const repo = new SessionNoteRepository(tx);
      const note = await repo.lock(actor.requireSpace(), id);
      note.assertVersion(req.version);
      const now = new Date();
      const text = req.text === null ? null : this.sensitive.hide(req.text);
      if (text !== null && text !== note.text) await repo.save(note.rewrite(text, now));
      else note.turn(req.on, now);
      await repo.save(note);
      await once.remember({ id });
    });
    return this.notes.list(actor, sessionId);
  }
}
