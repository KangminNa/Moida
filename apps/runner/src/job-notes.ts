import { JobAfter } from './job-after';
import { JobBrief } from './job-brief';
import { JobDecided } from './job-decided';
import { JobHere } from './job-here';
import { JobHooks } from './job-hooks';
import { JobLeadReplies } from './job-lead-replies';
import { JobLedger } from './job-ledger';
import { JobPlan } from './job-plan';
import { JobProfile } from './job-profile';
import { JobProject } from './job-project';
import { JobProjectTools } from './job-project-tools';
import { JobRoom } from './job-room';
import { JobRoute } from './job-route';
import { JobSkills } from './job-skills';
import { JobVerify } from './job-verify';
import { JobWorkItem } from './job-work-item';
import type { Json } from './json';
import type { PromptPack } from './prompt-pack';

/** 지시문에 더할 payload의 단락 하나 (part로 그린다) */
export interface JobNote {
  part(prompts: PromptPack): string;
}

/**
 * 지시문에 더할 payload의 단락들 (있는 것만, 이 순서로): 나에 대한 기록(JobProfile, next_jobs의 profile, Moida 2 S4b: 역할 소개 다음에 그린다) · 프로젝트 지도(JobProject, next_jobs의 project, docs/운영.md 13.2: 그 다음에) · 일감(JobWorkItem, next_jobs의 work_item, 13.3 P3: 그 다음에) · 작업장의 작업(JobRoom, next_jobs의 room, 작업장.md 14.1: 그 다음에) · 지금 자리(JobHere, next_jobs의 here, 2026-12-07: Moda 회차만) · 맡긴 쪽의 지시서(JobBrief, Moda 2 S4a) · set_plan으로 정한 계획(JobPlan, 2026-11-20) · 앞 단계의 결과
 * (JobAfter, D2 순서가 있는 위임) · 대표의 답(JobLeadReplies, 2026-11-24 대표 ↔ 에이전트 대화) · 이 일의 방법(JobRoute, C4 2026-11-27) · 검증 · 고치기(JobVerify, L2 2026-11-27) ·
 * 확인 필요 판단의 답(JobDecided, L3 2026-11-28) · 계획을 다시 세울 때(JobLedger, 2026-11-28 진행 장부) · 에이전트 훅(JobHooks, next_jobs의 hooks, P5) · 프로젝트 도구(JobProjectTools, next_jobs의 project_tools, 2026-12-10) ·
 * 쓸 수 있는 스킬(JobSkills, next_jobs의 skill_choices, 2026-11-28 역할마다 스킬을 키운다:
 * 서버가 그 칸을 보낸 에이전트의 일에만)
 */
// biome-ignore lint/complexity/noStaticOnlyClass: payload 단락 고르기 한 곳 (Job이 부른다)
export class JobNotes {
  /** raw는 next_jobs의 일 하나 (profile · skill_choices). 스킬의 교훈은 SKILL.md에 얹혀 온다 (Moida 2 S4c) */
  static from(payload: Json, raw: Json): readonly JobNote[] {
    return [
      // 나에 대한 기록 (Moida 2 S4b): Job.prompt가 역할 소개 바로 다음으로 옮긴다
      JobProfile.from(raw.list('profile')),
      // 프로젝트 지도 (docs/운영.md 13.2): Job.prompt가 나에 대한 기록 다음, 할 일 앞으로 옮긴다
      JobProject.from(raw),
      // 일감 (docs/운영.md 13.3 P3): 프로젝트 지도 다음, 할 일 앞
      JobWorkItem.from(raw),
      // 작업장의 작업 (docs/작업장.md 14.1 W3a): 일감 다음, 할 일 앞
      JobRoom.from(raw),
      // 지금 자리 (2026-12-07): Moda 회차의 프로젝트 · 저장소. 작업장의 작업 다음, 할 일 앞
      JobHere.from(raw),
      JobBrief.from(payload),
      JobPlan.from(payload),
      JobAfter.from(payload),
      JobLeadReplies.from(payload),
      JobRoute.from(payload),
      JobVerify.from(payload),
      JobDecided.from(payload),
      JobLedger.from(payload),
      // 에이전트 훅 (docs/운영.md D28 · 13.5 P5): on_start의 글과 끝내기 전에 러너가 돌리는 검사
      JobHooks.from(raw),
      // 프로젝트 도구 (2026-12-10 B): 그 프로젝트에서 에이전트가 남긴 도구. 칸 일이면 러너가 ../tools/<이름>/에 푼다
      JobProjectTools.from(raw),
      raw.field('skill_choices') === undefined ? null : JobSkills.from(raw.list('skill_choices')),
    ].flatMap((p) => p ?? []);
  }
}
