import { Injectable } from '@nestjs/common';
import { Actor, BaseQuery, NotFound, SettingActor, type SettingChangeInput } from '../../platform';
import { profileNotes } from '../task.schema';
import type { ProfileNoteRow } from '../task.tables';
import {
  ProfileListView,
  ProfileNoteView,
  ProfileSettingsView,
  ProfileSettingView,
} from './profile-note.view';

/** 에이전트의 지시문에 싣는 줄 */
export type JobProfileLine = Pick<ProfileNoteRow, 'block' | 'body' | 'certainty'>;

// 나에 대한 기록 읽기 (Moida 2 S4b): 콘솔(관리자) · get_settings profile(제안하는 에이전트) · 에이전트의 지시문(러너)
@Injectable()
export class ProfileNoteQuery extends BaseQuery {
  /** 콘솔에 싣는 끝낸 줄 (최근 것) */
  private static readonly ENDED_MAX = 50;

  /** 콘솔: 끝내지 않은 줄 모두와 최근에 끝낸 줄 (관리자만) */
  async list(actor: Actor): Promise<ProfileListView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const live = await this.live(spaceId);
    const ended = await this.sql<ProfileNoteRow[]>`
      SELECT * FROM task.profile_notes WHERE space_id = ${spaceId} AND ended_at IS NOT NULL
      ORDER BY ended_at DESC LIMIT ${ProfileNoteQuery.ENDED_MAX}`;
    return new ProfileListView(
      live.map((r) => new ProfileNoteView(r)),
      ended.map((r) => new ProfileNoteView(r)),
    );
  }

  /** get_settings { kind: profile }: 끝내지 않은 줄 모두 */
  async settings(actor: Actor): Promise<ProfileSettingsView> {
    return new ProfileSettingsView(await this.live(SettingActor.spaceOf(actor)));
  }

  /** 제안의 지금 값 (만들기면 null) */
  async settingNow(actor: Actor, change: SettingChangeInput): Promise<ProfileSettingView | null> {
    const spaceId = SettingActor.spaceOf(actor);
    if (change.targetId === null) return null;
    const row = await this.row(profileNotes, { space_id: spaceId, id: change.targetId });
    if (!row) throw new NotFound('기록을 찾을 수 없어요');
    return new ProfileSettingView(row);
  }

  /** 에이전트의 일에 실을 줄 (next_jobs의 profile): 끝내지 않은 줄, 블록 · 확정 먼저 · 쓴 순서 */
  async forJob(actor: Actor, spaceId: string): Promise<readonly JobProfileLine[]> {
    actor.assertCan(Actor.RUN);
    return (await this.live(spaceId)).map((r) => ({
      block: r.block,
      body: r.body,
      certainty: r.certainty,
    }));
  }

  private live(spaceId: string): Promise<ProfileNoteRow[]> {
    return this.sql<ProfileNoteRow[]>`
      SELECT * FROM task.profile_notes WHERE space_id = ${spaceId} AND ended_at IS NULL
      ORDER BY CASE block WHEN 'me' THEN 0 WHEN 'company' THEN 1 ELSE 2 END,
        certainty = 'inferred', created_at, id`;
  }
}
