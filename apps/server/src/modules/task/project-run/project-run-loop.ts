import type { Sql } from '../../platform';
import type { Agent } from '../agent/agent';
import type { Chat } from '../chat/chat';
import { ChatRepository } from '../chat/chat.repository';
import type { ReviewTrail } from '../chat/chat.view';
import type { ChatTurnRow } from '../chat/chat-history.policy';
import type { ChatTurnStateRow } from '../chat/chat-result.policy';
import { ChatUpdates } from '../chat/chat-update.policy';
import type { PromptTemplates } from '../skill/prompt-templates';
import { Task } from '../task/task';
import { TaskRepository } from '../task/task.repository';
import { ProjectRun, type RunBudget } from './project-run';
import { ProjectRunRepository, type RunCodeResult } from './project-run.repository';
import { type RunCheckResult, RunCriteria, type RunCriterion } from './run-criteria.policy';

// 끝까지 모드의 회차 넘기기 (2026-12-11, docs/운영.md 13.7): 부르는 쪽의 트랜잭션에서 (ServiceQueue와 같은 방식).
// ChatResultService가 카드를 만들 차례(CARD · NONE)에 settle을 부른다: 끝까지 모드의 대화면 서버가 끝 조건을 따지고
// 모두 통과 · 멈춤이면 대화에 한 줄을 남기고 카드는 부르는 쪽이 만든다 (사람은 결과만 승인, 머지는 늘 사람).
// 아니면 카드 대신 다음 회차를 연다. 사람 승인을 기다리는 회차면 카드를 사람에게 보내고 waiting_human
export class ProjectRunLoop {
  private static readonly END_LINE: Record<string, string> = {
    passed: '끝 조건을 모두 통과했어요',
    budget_hours: '시간 예산을 다 써서 멈췄어요',
    budget_turns: '회차 예산을 다 써서 멈췄어요',
    stall: '나아지지 않아 멈췄어요',
  };
  private static readonly TESTS_SHOWN = 8;

  constructor(private readonly tx: Sql) {}

  /** 이 대화가 끝까지 모드의 것이면 그것 (검토 루프가 회차 수 · 조건을 본다). 아니면 null */
  runOf(chat: Chat): Promise<ProjectRun | null> {
    return new ProjectRunRepository(this.tx).openByChat(chat.spaceId, chat.id, false);
  }

  /**
   * 회차가 가라앉아 카드를 만들 차례에: true면 다음 회차를 열었다 (부르는 쪽은 카드를 만들지 않는다).
   * false면 끝까지 모드의 대화가 아니거나 끝났거나 사람을 기다린다 (부르는 쪽이 카드를 만든다)
   */
  async settle(
    chat: Chat,
    partner: Agent | undefined,
    turn: Pick<ChatTurnStateRow, 'status'>,
    trail: ReviewTrail | null,
    previous: readonly ChatTurnRow[],
    prompts: PromptTemplates,
    now: Date,
  ): Promise<boolean> {
    const runs = new ProjectRunRepository(this.tx);
    const run = await runs.openByChat(chat.spaceId, chat.id, true);
    if (run === null || partner === undefined) return false;
    if (turn.status === Task.WAITING) {
      run.waitHuman(now);
      await runs.save(run);
      return false;
    }
    const code = await runs.codeResultsOf(chat.spaceId, chat.id, run.startedAt);
    const facts = {
      workItems: await runs.workItemsOf(run.projectId),
      trail,
      commands: await runs.commandsOf(run.projectId),
      checks: code[0]?.checks ?? null,
    };
    const results = RunCriteria.judge(run.criteria, facts);
    const passed = results.filter((r) => r.ok).length;
    const next = run.judge(passed, results.length, now);
    await runs.save(run);
    await runs.addCheck(run.checkRow(chat.turns, results));
    const chats = new ChatRepository(this.tx);
    if (next === ProjectRun.PASSED || next === ProjectRun.STOPPED) {
      const line = ProjectRunLoop.END_LINE[run.stopReason ?? 'passed'];
      chat.note(
        ChatUpdates.REVIEW,
        `끝까지 모드: ${line} (${passed}/${results.length})${ProjectRunLoop.testsLine(code)}`,
        null,
        chat.partnerId,
        now,
      );
      await chats.save(chat);
      return false;
    }
    const message = prompts.fill('project-next', {
      ...ProjectRunLoop.fields(
        run.goal,
        run.criteria,
        results,
        run.turns + 1,
        run.budget.turns,
        run.budget.hours - run.hoursUsed(now),
      ),
      replan: next === ProjectRun.REPLAN ? 'replan' : null,
      review: ProjectRunLoop.reviewNotes(trail),
    });
    const note = `끝까지 모드 ${run.turns + 1}회차: 조건 ${passed}/${results.length} 통과`;
    const task = chat.fix(partner, message, previous, now, { by: ProjectRun.BY, note });
    await chats.save(chat);
    await new TaskRepository(this.tx).insertOnce(task);
    return true;
  }

  /**
   * 결과 카드를 반려했다 (ChatService.closeByCard, 대화를 잠근 뒤): 도는 끝까지 모드를 멈춘다 (stopped: human).
   * 고쳐 달라는 카드는 그 말이 다음 회차가 되어 루프가 이어진다
   */
  async rejected(chat: Chat, now: Date): Promise<void> {
    const runs = new ProjectRunRepository(this.tx);
    const run = await runs.openByChat(chat.spaceId, chat.id, true);
    if (run === null) return;
    run.stop(now);
    await runs.save(run);
    chat.note(ChatUpdates.REVIEW, '끝까지 모드: 결과를 반려해 멈췄어요', null, chat.partnerId, now);
  }

  /** 첫 회차의 메시지 (틀 project-run): 거른 조건과 예산으로 */
  static firstMessage(
    goal: string,
    criteria: readonly RunCriterion[],
    budget: RunBudget,
    prompts: PromptTemplates,
  ): string {
    const fields = ProjectRunLoop.fields(goal, criteria, null, 1, budget.turns, budget.hours);
    return prompts.fill('project-run', fields);
  }

  /** 검토 · Moda 판단 틀의 완료 조건: review 조건의 줄을 앞에 더한다 */
  static planFields<T extends { criteria: string | null }>(run: ProjectRun | null, plan: T): T {
    if (run === null) return plan;
    const lines = RunCriteria.reviewLines(run.criteria).map((l) => `- ${l} (끝 조건)`);
    const criteria = [...lines, ...(plan.criteria ? [plan.criteria] : [])].join('\n') || null;
    return { ...plan, criteria };
  }

  /** 틀 project-run · project-next의 공통 자리: 목표 · 조건과 지금 결과 · 남은 예산 */
  private static fields(
    goal: string,
    criteria: readonly RunCriterion[],
    results: readonly RunCheckResult[] | null,
    turn: number,
    turns: number,
    hoursLeft: number,
  ) {
    const lines = criteria.map((c, i) => {
      const r = results?.[i];
      const mark = r === undefined ? '-' : r.ok ? '- [통과]' : '- [아직]';
      return `${mark} ${RunCriteria.label(c)}${r ? `: ${r.note}` : ''}`;
    });
    return {
      goal,
      criteria: lines.join('\n'),
      turn: String(turn),
      turns: String(turns),
      hoursLeft: Math.max(0, hoursLeft).toFixed(1),
    };
  }

  /** 실행 동안 바뀐 시험 파일 (끝 카드 앞 줄: AI가 시험을 느슨하게 고쳐 통과했는지 사람이 본다) */
  private static testsLine(code: readonly RunCodeResult[]): string {
    const tests = RunCriteria.testFiles(code.flatMap((c) => c.files));
    if (tests.length === 0) return '';
    const shown = tests.slice(0, ProjectRunLoop.TESTS_SHOWN);
    const more = tests.length - shown.length;
    return ` · 바뀐 시험 파일 ${tests.length}개: ${shown.join(', ')}${more > 0 ? ` 외 ${more}개` : ''}`;
  }

  /** 이번 회차의 검토 루프에서 떨어진 단계의 의견 (다음 회차가 고칠 것) */
  private static reviewNotes(trail: ReviewTrail | null): string | null {
    if (trail === null || trail.passed) return null;
    const notes = (trail.rounds.at(-1) ?? []).filter((s) => !s.ok).flatMap((s) => s.notes);
    return (
      notes
        .slice(0, 8)
        .map((n) => `- ${n}`)
        .join('\n') || null
    );
  }
}
