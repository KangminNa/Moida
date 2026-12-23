import { Injectable } from '@nestjs/common';
import {
  Actor,
  BaseQuery,
  Forbidden,
  NotFound,
  SettingActor,
  type SettingChangeInput,
} from '../../platform';
import { profileNotes } from '../task.schema';
import type { ProfileNoteRow, TaskRow } from '../task.tables';
import {
  ProfileListView,
  ProfileNoteView,
  ProfileSettingsView,
  ProfileSettingView,
} from './profile-note.view';
import { type OwnerMessage, ProfileTidy } from './profile-tidy.policy';

/** 에이전트의 지시문에 싣는 줄 */
export type JobProfileLine = Pick<ProfileNoteRow, 'block' | 'body' | 'certainty'>;

// 나에 대한 기록 읽기 (Moida 2 S4b): 콘솔(관리자) · get_settings profile(제안하는 에이전트) · 에이전트의 지시문(러너)
@Injectable()
export class ProfileNoteQuery extends BaseQuery {
  /** 콘솔에 싣는 끝낸 줄 (최근 것) */
  private static readonly ENDED_MAX = 50;
  /** 대화 회차의 request_id (chat:<대화>:<회차>, ChatRequest.turn): 덧붙인 말의 답 · 검토는 빼고 */
  private static readonly TURN = '^chat:[0-9a-f-]{36}:[0-9]+$';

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

  /** 기록 정리 (ProfileTidy): Moda (2026-12-14 에이전트는 Moda 하나). 없으면 null */
  async memoryAgentOf(actor: Actor, spaceId: string): Promise<string | null> {
    ProfileNoteQuery.assertSpace(actor, spaceId);
    const [row] = await this.sql<{ id: string }[]>`
      SELECT id FROM task.agents
      WHERE space_id = ${spaceId} AND lead AND deleted_at IS NULL`;
    return row?.id ?? null;
  }

  /** 기록 정리: 가장 최근의 정리 일 */
  async lastTidy(
    actor: Actor,
    spaceId: string,
  ): Promise<Pick<TaskRow, 'status' | 'created_at'> | null> {
    ProfileNoteQuery.assertSpace(actor, spaceId);
    const [row] = await this.sql<Pick<TaskRow, 'status' | 'created_at'>[]>`
      SELECT status, created_at FROM task.tasks
      WHERE space_id = ${spaceId} AND request_id LIKE ${`${ProfileTidy.PREFIX}${spaceId}:%`}
      ORDER BY created_at DESC, id DESC LIMIT 1`;
    return row ?? null;
  }

  /**
   * 기록 정리: since 뒤에 관리자가 대화에 직접 쓴 메시지 (회차의 지시, 최근 것부터). 기기가 보낸 것 · 서버가 다시 맡긴 회차 ·
   * 자동화 회차는 뺀다 (관리자가 쓴 말이 아니다)
   */
  async ownerMessages(actor: Actor, spaceId: string, since: Date | null): Promise<OwnerMessage[]> {
    ProfileNoteQuery.assertSpace(actor, spaceId);
    return this.sql<OwnerMessage[]>`
      SELECT instruction, created_at FROM task.tasks
      WHERE space_id = ${spaceId} AND owner_id IS NULL AND request_id ~ ${ProfileNoteQuery.TURN}
        AND payload->'chat'->>'via' IS NULL AND payload->'chat'->>'fix' IS NULL
        AND coalesce(payload->'chat'->>'requestId', '') NOT LIKE 'schedule:%'
        AND (${since}::timestamptz IS NULL OR created_at > ${since}::timestamptz)
      ORDER BY created_at DESC, id DESC LIMIT ${ProfileTidy.MESSAGES_MAX}`;
  }

  /** 기록 정리: 끝내지 않은 줄 (id까지) */
  async liveNotes(actor: Actor, spaceId: string): Promise<ProfileNoteRow[]> {
    ProfileNoteQuery.assertSpace(actor, spaceId);
    return this.live(spaceId);
  }

  private static assertSpace(actor: Actor, spaceId: string): void {
    if (actor.spaceId !== null && actor.spaceId !== spaceId) throw new Forbidden('space');
  }

  private live(spaceId: string): Promise<ProfileNoteRow[]> {
    return this.sql<ProfileNoteRow[]>`
      SELECT * FROM task.profile_notes WHERE space_id = ${spaceId} AND ended_at IS NULL
      ORDER BY CASE block WHEN 'me' THEN 0 WHEN 'company' THEN 1 ELSE 2 END,
        certainty = 'inferred', created_at, id`;
  }
}
