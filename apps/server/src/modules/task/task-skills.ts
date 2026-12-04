import { Injectable, type OnModuleInit } from '@nestjs/common';
import { CoreWorkers } from '../platform';
import { RepoSkillGateway } from './skill/repo-skill.gateway';
import { SkillController } from './skill/skill.api';
import { SkillQuery } from './skill/skill.query';
import { SkillService } from './skill/skill.service';
import { SkillDraftController } from './skill-draft/skill-draft.api';
import { SkillDraftQuery } from './skill-draft/skill-draft.query';
import { SkillDraftService } from './skill-draft/skill-draft.service';
import { SkillImportGateway } from './skill-draft/skill-import.gateway';
import { SkillPilotHandler } from './skill-draft/skill-pilot.handler';
import { SkillPilotService } from './skill-draft/skill-pilot.service';
import { SkillReviewHandler } from './skill-use/skill-review.handler';
import { SkillReviewQuery } from './skill-use/skill-review.query';
import { SkillRoleController } from './skill-use/skill-use.api';
import { SkillUseQuery } from './skill-use/skill-use.query';
import { SkillUseService } from './skill-use/skill-use.service';

// 러너 스킬 (2026-11-10 콘솔 판)과 역할마다 스킬을 키우기 (2026-11-28: 고르기 use_skill · 점수 · 제안 propose_skill · 역할의 성장 점검)를
// 모듈에 잇는다 (task.module이 길어지지 않게 TaskLessons처럼 따로). 도구 클래스는 TaskTools에 있다
@Injectable()
export class TaskSkills implements OnModuleInit {
  /** 모듈의 providers에 펼치는 것 */
  static readonly PROVIDERS = [
    TaskSkills,
    // 저장소 skills/의 러너 스킬 (서버 이미지에 함께 든 판). 처음 한 번 읽는다
    { provide: RepoSkillGateway, useFactory: () => RepoSkillGateway.fromEnv() },
    SkillQuery,
    SkillService,
    SkillUseQuery,
    SkillUseService,
    SkillDraftQuery,
    SkillDraftService,
    // 바깥 스킬 가져오기 (P7): 관리자가 준 주소 하나를 GET
    SkillImportGateway,
    SkillReviewQuery,
    SkillReviewHandler,
    // 스킬 바뀜: 제안 → 서버 검사 → 시범 → 반영 · 되돌림 (Moda 2 S4c)
    SkillPilotService,
    SkillPilotHandler,
  ] as const;
  /** 모듈의 controllers에 펼치는 것 */
  static readonly CONTROLLERS = [
    SkillController,
    SkillDraftController,
    SkillRoleController,
  ] as const;

  constructor(
    private readonly workers: CoreWorkers,
    private readonly reviews: SkillReviewHandler,
    private readonly pilots: SkillPilotHandler,
  ) {}

  onModuleInit(): void {
    for (const topic of SkillReviewHandler.TOPICS) this.workers.on(topic, this.reviews);
    for (const topic of SkillPilotHandler.TOPICS) this.workers.on(topic, this.pilots);
  }
}
