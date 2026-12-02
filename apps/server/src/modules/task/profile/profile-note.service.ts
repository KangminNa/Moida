import { Injectable } from '@nestjs/common';
import {
  type Actor,
  EntityService,
  Idempotency,
  SettingActor,
  type SettingChangeInput,
  SettingOutcome,
  type Sql,
  type VersionInput,
} from '../../platform';
import { SettingChanges } from '../setting-change/setting-change.policy';
import { ProfileEdit } from './profile-edit';
import { ProfileNote } from './profile-note';
import type { AddProfileNoteInput } from './profile-note.input';
import { ProfileNoteRepository } from './profile-note.repository';

// 나에 대한 기록 쓰기 (Moida 2 S4b, docs/운영.md 7장): 관리자의 쓰기 · 끝내기 · 지우기(사람이 정한 것이라 바로),
// AI의 제안을 승인한 바꾸기(설정 바꾸기 profile: 더하기 · 끝내기, 관리자가 쓴 줄은 끝내지 못함)
@Injectable()
export class ProfileNoteService extends EntityService<ProfileNote> {
  private static readonly ADD = 'profile_note_add';

  protected store(tx: Sql): ProfileNoteRepository {
    return new ProfileNoteRepository(tx);
  }

  /** 관리자가 한 줄 쓴다 (확정). 같은 requestId는 처음 줄 */
  async add(actor: Actor, req: AddProfileNoteInput): Promise<ProfileNote> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    return this.transaction(async (tx) => {
      const notes = new ProfileNoteRepository(tx);
      const once = new Idempotency(tx, actor.id ?? spaceId, req.requestId, ProfileNoteService.ADD);
      const before = await once.previous();
      if (before) return notes.load(spaceId, String(before.noteId));
      const note = ProfileNote.open(
        {
          spaceId,
          block: req.block,
          body: req.body,
          certainty: ProfileNote.STATED,
          writtenBy: ProfileNote.OWNER,
          source: null,
          approvalId: null,
        },
        await notes.liveLength(spaceId, req.block),
        new Date(),
      );
      await notes.save(note);
      await once.remember({ noteId: note.id });
      return note;
    });
  }

  /** 관리자가 끝낸다 (AI가 쓴 줄도). 본 version이 지금과 다르면 409 */
  end(actor: Actor, req: VersionInput): Promise<ProfileNote> {
    return this.changeAsOwner(actor, req, (note) => note.end(ProfileNote.OWNER, new Date()));
  }

  /** 관리자가 지우라고 한 줄을 완전히 지운다 (원칙 2의 예외) */
  async remove(actor: Actor, req: VersionInput): Promise<void> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    await this.transaction(async (tx) => {
      const notes = new ProfileNoteRepository(tx);
      const note = await notes.lock(spaceId, req.id);
      note.assertVersion(req.version);
      await notes.remove(note);
    });
  }

  /** 설정 바꾸기 제안의 미리 해 보기: 같은 줄(ProfileEdit)을 지나고 저장하지 않는다 */
  async rehearseSetting(actor: Actor, change: SettingChangeInput): Promise<void> {
    const spaceId = SettingActor.spaceOf(actor);
    await this.transaction(async (tx) => {
      await new ProfileEdit(tx, spaceId).apply(change, null, new Date());
    });
  }

  /** 승인한 설정 바꾸기: 결재마다 한 번 */
  async applySetting(actor: Actor, change: SettingChangeInput): Promise<void> {
    const spaceId = SettingOutcome.spaceOf(actor, change.key);
    await SettingOutcome.settle(
      (work) => this.transaction(work),
      SettingChanges.TOPIC,
      spaceId,
      change.key,
      async (tx) => {
        const repo = new ProfileNoteRepository(tx);
        for (const note of await new ProfileEdit(tx, spaceId).apply(change, change.key, new Date()))
          await repo.save(note);
      },
    );
  }
}
