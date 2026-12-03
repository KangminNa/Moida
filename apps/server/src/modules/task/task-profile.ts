import { Injectable, type OnModuleInit } from '@nestjs/common';
import { CoreWorkers, SettingKinds } from '../platform';
import { ProfileEdit } from './profile/profile-edit';
import { ProfileNoteController } from './profile/profile-note.api';
import { ProfileNoteQuery } from './profile/profile-note.query';
import { ProfileNoteService } from './profile/profile-note.service';
import { ProfileTidyHandler } from './profile/profile-tidy.handler';

// 나에 대한 기록 (Moida 2 S4b, docs/운영.md 7장)을 모듈에 잇는다 (task.module이 길어지지 않게 TaskLessons처럼 따로):
// 관리자의 콘솔(api/profile), AI의 제안(propose_setting profile → 승인), 모든 에이전트의 일에 싣기(JobService → next_jobs의 profile)
@Injectable()
export class TaskProfile implements OnModuleInit {
  static readonly PROVIDERS = [
    TaskProfile,
    ProfileNoteQuery,
    ProfileNoteService,
    ProfileTidyHandler,
  ] as const;
  static readonly CONTROLLERS = [ProfileNoteController] as const;

  constructor(
    private readonly workers: CoreWorkers,
    private readonly kinds: SettingKinds,
    private readonly tidy: ProfileTidyHandler,
    private readonly query: ProfileNoteQuery,
    private readonly notes: ProfileNoteService,
  ) {}

  onModuleInit(): void {
    // 하루 한 번 기록 정리: 대화의 회차가 끝날 때마다 때가 됐는지 본다
    for (const topic of ProfileTidyHandler.TOPICS) this.workers.on(topic, this.tidy);
    this.kinds.register({
      ...ProfileEdit.SETTING,
      read: (a) => this.query.settings(a),
      current: async (a, c) => (await this.query.settingNow(a, c))?.toJSON() ?? null,
      rehearse: (a, c) => this.notes.rehearseSetting(a, c),
      apply: (a, c) => this.notes.applySetting(a, c),
    });
  }
}
