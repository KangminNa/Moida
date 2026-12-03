import { Injectable, type OnModuleInit } from '@nestjs/common';
import { CoreWorkers } from '../platform';
import { SkillLessonController } from './skill-lesson/skill-lesson.api';
import { SkillLessonHarmHandler } from './skill-lesson/skill-lesson.handler';
import { SkillLessonQuery } from './skill-lesson/skill-lesson.query';
import { SkillLessonService } from './skill-lesson/skill-lesson.service';
import { LessonHandler } from './task/lesson.handler';
import { LessonQuery } from './task/lesson.query';

// 피드백에서 배우기 (2026-11-20)와 스킬의 교훈 (Moida 2 S4c, 배운 규칙을 스킬의 "## 교훈" 줄로)을 모듈에 잇는다
// (task.module이 길어지지 않게 TaskProfile처럼 따로).
//   관리자의 수정 요청 → 배우기 일이 될 만큼 쌓였는지(LessonHandler) · 그 일이 따른 교훈의 해로움(SkillLessonHarmHandler).
//   에이전트의 propose_lesson(도구는 TaskTools) · 관리자의 api/lessons
@Injectable()
export class TaskLessons implements OnModuleInit {
  /** 모듈의 providers에 펼치는 것 */
  static readonly PROVIDERS = [
    TaskLessons,
    LessonQuery,
    LessonHandler,
    SkillLessonQuery,
    SkillLessonService,
    SkillLessonHarmHandler,
  ] as const;
  static readonly CONTROLLERS = [SkillLessonController] as const;

  constructor(
    private readonly workers: CoreWorkers,
    private readonly lessons: LessonHandler,
    private readonly harms: SkillLessonHarmHandler,
  ) {}

  onModuleInit(): void {
    for (const topic of LessonHandler.TOPICS) this.workers.on(topic, this.lessons);
    for (const topic of SkillLessonHarmHandler.TOPICS) this.workers.on(topic, this.harms);
  }
}
