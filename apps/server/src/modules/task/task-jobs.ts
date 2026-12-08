import { TurnBudgetJob } from './chat/turn-budget.job';
import { TurnBudgetQuery } from './chat/turn-budget.query';
import { TurnBudgetService } from './chat/turn-budget.service';
import { JobService } from './task/job.service';
import { JobContextQuery } from './task/job-context.query';
import { JobSubmitService } from './task/job-submit.service';
import { TaskRoomTalks } from './task-room-talks';

// 러너가 일을 빌리고 끝내는 길 (task.module이 길어지지 않게 TaskSources처럼 목록만): 빌리기 · 진행 · 돌려주기(JobService),
// 끝내기(JobSubmitService), 빌려 주는 일에 함께 싣는 것(JobContextQuery: 결과물 · 소식 · 나에 대한 기록 · 작업장 · 커넥터),
// 작업장 회원의 대화 입구(TaskRoomTalks, W3c), 요청 예산(TurnBudgetJob)
// biome-ignore lint/complexity/noStaticOnlyClass: 모듈에 펼칠 목록 하나
export class TaskJobs {
  static readonly PROVIDERS = [
    JobService,
    JobSubmitService,
    JobContextQuery,
    TaskRoomTalks,
    // 요청 예산 · 맡을 러너 없음 (2026-12-08): 1분마다 세어 멈추기 · 알리기, 위임 전 확인(TaskService.delegate)
    TurnBudgetQuery,
    TurnBudgetService,
    TurnBudgetJob,
  ] as const;
}
