import { Injectable, type OnModuleInit } from '@nestjs/common';
import { SettingKinds } from '../platform';
import { AppQuery } from './app/app.query';
import { AppService } from './app/app.service';
import { AppEdit } from './app/app-edit';

// blog가 가진 설정 중 대화로 바꾸는 것 (2026-11-15 D): 스토어의 앱 (스토어 1단계: 이름 · 주소 · 종류 · 설명 · 순서 · 편집 방침,
// 공개 여부는 관리자만). 블로그 메뉴는 2026-12-02(Moida 2 S5c)에 없앴다: 메뉴는 앱 코드의 화면이다
@Injectable()
export class BlogSettings implements OnModuleInit {
  constructor(
    private readonly kinds: SettingKinds,
    private readonly appQuery: AppQuery,
    private readonly apps: AppService,
  ) {}

  onModuleInit(): void {
    this.kinds.register({
      ...AppEdit.SETTING,
      read: (a) => this.appQuery.settings(a),
      current: async (a, c) => (await this.appQuery.settingNow(a, c))?.toJSON() ?? null,
      rehearse: (a, c) => this.apps.rehearseSetting(a, c),
      apply: (a, c) => this.apps.applySetting(a, c),
    });
  }
}
