import { BaseEntity, Conflict, DomainEvent, RuleViolation, TableEntity } from '../../platform';
import type {
  ProjectRunCheckNew,
  ProjectRunNew,
  ProjectRunRow,
  ProjectRunStatus,
  ProjectRunStopReason,
} from '../task.tables';
import { ProjectRunView } from './project-run.view';
import { type RunCheckResult, RunCriteria, type RunCriterion } from './run-criteria.policy';

/** 끝까지 모드의 예산: 시간과 회차 수. 먼저 닿는 쪽에서 멈춘다 */
export interface RunBudget {
  readonly hours: number;
  readonly turns: number;
}

/** 시작할 때 받는 것 (ProjectRunStartInput) */
export interface RunAsk {
  readonly requestId: string;
  readonly goal: string;
  readonly done: readonly RunCriterion[];
  readonly hours: number | null;
  readonly turns: number | null;
}

// 끝까지 모드 하나 (task.project_runs, 2026-12-11, docs/운영.md 13.7): 프로젝트에 목표와 끝 조건을 걸면 Moda가 대화 하나에서
// 사람 없이 회차를 이어 돈다. 회차가 가라앉을 때마다 서버가 끝 조건을 따져(judge) 통과 · 멈춤 · 다음 회차를 정한다.
// running → passed | stopped, 사람 승인을 기다리는 회차면 waiting_human (카드가 사람에게 가고, 다음에 가라앉으면 다시 running)
export class ProjectRun extends TableEntity<ProjectRunRow, ProjectRunNew> {
  static readonly CHANGED = 'task.project_run.changed';
  /** 다음 회차의 까닭 (payload.chat.fixBy): 요청 예산은 이 회차부터 새로 센다 (TurnBudgetQuery) */
  static readonly BY = 'run';
  /** 끝까지 모드가 연 대화의 요청 id 앞부분 */
  static readonly CHAT_PREFIX = 'run:';
  static readonly BUDGET_DEFAULT: RunBudget = { hours: 8, turns: 20 };
  static readonly HOURS_MAX = 48;
  static readonly TURNS_MAX = 100;
  static readonly GOAL_MAX = 4000;
  /** 통과한 조건 수가 이만큼 잇달아 늘지 않으면 방법을 바꾸라고 하고, STALL_STOP에서 멈춘다 */
  static readonly STALL_REPLAN = 3;
  static readonly STALL_STOP = 5;
  /** judge의 결과 */
  static readonly PASSED = 'passed';
  static readonly STOPPED = 'stopped';
  static readonly NEXT = 'next';
  static readonly REPLAN = 'replan';
  private static readonly OPEN: readonly ProjectRunStatus[] = ['running', 'waiting_human'];

  static open(spaceId: string, projectId: string, chatId: string, ask: RunAsk, now: Date) {
    const goal = ask.goal.trim();
    if (!goal || goal.length > ProjectRun.GOAL_MAX)
      throw new RuleViolation(`목표는 1~${ProjectRun.GOAL_MAX}자예요`).because('goal');
    return new ProjectRun(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        project_id: projectId,
        chat_id: chatId,
        request_id: ask.requestId,
        goal,
        done: RunCriteria.parse(ask.done),
        budget: ProjectRun.budgetOf(ask),
        status: 'running',
        stop_reason: null,
        turns: 0,
        best_passed: 0,
        stalled: 0,
        version: 1,
        started_at: now,
        ended_at: null,
        created_at: now,
        updated_at: now,
      },
      true,
    ).changed();
  }

  /** 받은 예산 (비운 칸은 기본값) */
  static budgetOf(ask: Pick<RunAsk, 'hours' | 'turns'>): RunBudget {
    return {
      hours: ask.hours ?? ProjectRun.BUDGET_DEFAULT.hours,
      turns: ask.turns ?? ProjectRun.BUDGET_DEFAULT.turns,
    };
  }

  static restore(row: ProjectRunRow): ProjectRun {
    return new ProjectRun(row);
  }

  get spaceId(): string {
    return this.row.space_id;
  }

  get projectId(): string {
    return this.row.project_id;
  }

  get chatId(): string {
    return this.row.chat_id;
  }

  get goal(): string {
    return this.row.goal;
  }

  get status(): ProjectRunStatus {
    return this.row.status;
  }

  get stopReason(): ProjectRunStopReason | null {
    return this.row.stop_reason;
  }

  get startedAt(): Date {
    return this.row.started_at;
  }

  get turns(): number {
    return this.row.turns;
  }

  get criteria(): RunCriterion[] {
    return RunCriteria.restore(this.row.done);
  }

  get budget(): RunBudget {
    return this.row.budget as RunBudget;
  }

  /** 같은 requestId로 다시 보낸 시작인가: 다른 프로젝트면 409 */
  assertSameProject(projectId: string): void {
    if (this.row.project_id !== projectId)
      throw new Conflict('같은 requestId로 다른 프로젝트를 시작했어요').because('request_reused');
  }

  /** 회차가 사람 승인을 기다린다: 카드가 사람에게 간다 (running에서만, 두 번 불려도 같다) */
  waitHuman(now: Date): void {
    if (this.row.status !== 'running') return;
    this.put('status', 'waiting_human');
    this.put('updated_at', now);
    this.changed();
  }

  /**
   * 회차 하나가 가라앉았다: 서버가 따진 조건 수로 다음을 정한다 (PASSED · STOPPED · NEXT · REPLAN).
   * 예산(회차 · 시간)과 정체(통과 수가 STALL_STOP번 잇달아 늘지 않음)는 모두 통과가 아닐 때만 본다
   */
  judge(passed: number, total: number, now: Date): string {
    this.move(ProjectRun.OPEN, 'running');
    this.put('turns', this.row.turns + 1);
    this.put('updated_at', now);
    if (passed >= total) {
      this.close('passed', null, now);
      return ProjectRun.PASSED;
    }
    if (passed > this.row.best_passed) {
      this.put('best_passed', passed);
      this.put('stalled', 0);
    } else this.put('stalled', this.row.stalled + 1);
    const over = this.overBudget(now);
    if (over !== null) {
      this.close('stopped', over, now);
      return ProjectRun.STOPPED;
    }
    if (this.row.stalled >= ProjectRun.STALL_STOP) {
      this.close('stopped', 'stall', now);
      return ProjectRun.STOPPED;
    }
    this.changed();
    return this.row.stalled >= ProjectRun.STALL_REPLAN ? ProjectRun.REPLAN : ProjectRun.NEXT;
  }

  /** 관리자가 그만한다 */
  stop(now: Date): void {
    this.close('stopped', 'human', now);
  }

  /** 이 회차의 따진 기록 (task.project_run_checks, 추가만) */
  checkRow(turn: number, results: readonly RunCheckResult[]): ProjectRunCheckNew {
    return {
      id: BaseEntity.newId(),
      run_id: this.id,
      turn,
      results: [...results],
      passed: results.filter((r) => r.ok).length,
    };
  }

  /** 지금까지 쓴 시간 (시간 단위, 지시문 · 화면) */
  hoursUsed(now: Date): number {
    return (now.getTime() - this.row.started_at.getTime()) / 3600_000;
  }

  view(): ProjectRunView {
    return new ProjectRunView(this.row);
  }

  private overBudget(now: Date): ProjectRunStopReason | null {
    const budget = this.budget;
    if (this.row.turns >= budget.turns) return 'budget_turns';
    if (this.hoursUsed(now) >= budget.hours) return 'budget_hours';
    return null;
  }

  private close(status: ProjectRunStatus, reason: ProjectRunStopReason | null, now: Date): void {
    this.move(ProjectRun.OPEN, status);
    this.put('stop_reason', reason);
    this.put('ended_at', now);
    this.put('updated_at', now);
    this.changed();
  }

  private move(from: readonly ProjectRunStatus[], to: ProjectRunStatus): void {
    if (!from.includes(this.row.status))
      throw new Conflict(`이미 ${this.row.status} 상태예요`).because('run_state');
    this.put('status', to);
  }

  private changed(): this {
    this.record(
      new DomainEvent(ProjectRun.CHANGED, 1, this.row.space_id, {
        runId: this.id,
        projectId: this.row.project_id,
        status: this.row.status,
      }),
    );
    return this;
  }
}
