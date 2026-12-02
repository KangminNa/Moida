import { Injectable, type OnModuleInit } from '@nestjs/common';
import { SettingKinds } from '../platform';
import { ProfileEdit } from './profile/profile-edit';
import { ProfileNoteController } from './profile/profile-note.api';
import { ProfileNoteQuery } from './profile/profile-note.query';
import { ProfileNoteService } from './profile/profile-note.service';

// 나에 대한 기록 (Moida 2 S4b, docs/운영.md 7장)을 모듈에 잇는다 (task.module이 길어지지 않게 TaskRules처럼 따로):
// 관리자의 콘솔(api/profile), AI의 제안(propose_setting profile → 승인), 모든 에이전트의 일에 싣기(JobService → next_jobs의 profile)
@Injectable()
export class TaskProfile implements OnModuleInit {
  static readonly PROVIDERS = [TaskProfile, ProfileNoteQuery, ProfileNoteService] as const;
  static readonly CONTROLLERS = [ProfileNoteController] as const;

  constructor(
    private readonly kinds: SettingKinds,
    private readonly query: ProfileNoteQuery,
    private readonly notes: ProfileNoteService,
  ) {}

  onModuleInit(): void {
    this.kinds.register({
      ...ProfileEdit.SETTING,
      read: (a) => this.query.settings(a),
      current: async (a, c) => (await this.query.settingNow(a, c))?.toJSON() ?? null,
      rehearse: (a, c) => this.notes.rehearseSetting(a, c),
      apply: (a, c) => this.notes.applySetting(a, c),
    });
  }
}
