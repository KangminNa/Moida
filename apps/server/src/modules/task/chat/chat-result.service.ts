import { Injectable } from '@nestjs/common';
import {
  ActionChecks,
  type Actor,
  BaseService,
  Database,
  Forbidden,
  Idempotency,
  Lookups,
  type Sql,
  SystemActor,
} from '../../platform';
import type { Agent } from '../agent/agent';
import { AgentRepository } from '../agent/agent.repository';
import { Approval } from '../approval/approval';
import { ApprovalRepository } from '../approval/approval.repository';
import { RowApproval } from '../approval/row-approval.policy';
import { OutputRepository } from '../output/output.repository';
import { RunnerRepository } from '../runner/runner.repository';
import { SkillQuery } from '../skill/skill.query';
import { SkillLessonRepository } from '../skill-lesson/skill-lesson.repository';
import { Task } from '../task/task';
import { TaskRepository } from '../task/task.repository';
import { TaskEngine } from '../task/task-engine.policy';
import { TaskPlan } from '../task/task-plan.policy';
import type { Chat } from './chat';
import { ChatRepository } from './chat.repository';
import type { ChatReviewVerdict, ReviewStage } from './chat.view';
import { ChatRequest } from './chat-request.policy';
import { ChatResult } from './chat-result.policy';
import { ChatReview } from './chat-review.policy';
import { ChatUpdates } from './chat-update.policy';
import { ModaCheck } from './moda-check.policy';
import { ReviewLoop, type ReviewLoopStep } from './review-loop.policy';
import { TurnDeliver } from './turn-deliver.policy';

// 결과 결재 (2차 2단계 · 기획서 결정 2026-11-14) + 검토 루프 하나 (Moda 2 S4a, 2026-12-02 C안): 대화의 일이 바뀔 때마다
// (작업 상태 · 결재 요청) 회차가 가라앉았는지 보고 다음 하나를 한다. 짧은 답만 낸 회차는 아무것도 하지 않는다.
// 실을 것이 있거나 받을 것이 빠진 회차는 검토 루프(ReviewLoop): 1 기계 검사(받을 것 · 모듈의 빠진 점 · 러너 검사) →
// 2 검토 점수(검토자, 다른 엔진) → 3 Moda 판단. 떨어지면 그 문제로 다시 맡기고(result-fix) 고친 회차를 1부터 본다.
// 통과하면 결과 카드 하나: 검수 승인이 켜져 있으면 앱 안의 공개는 2의 검토자가 승인하고 나머지만 싣는다 (원칙 7의 예외).
// 끝내 통과하지 못하면 남은 문제와 함께 카드로, 실을 것이 없으면 대화에 한 줄.
// 카드에 실을 때 같은 이름의 결과물은 마지막 것만 싣고 앞의 것은 휴지통으로 (다시 맡긴 회차가 고쳐 낸 것).
// 카드 · 실린 결재 · 결과물은 함께 바뀌어야 해서 같은 트랜잭션에서 여러 묶음을 쓴다 (ApprovalService와 같은 까닭).
// 대화를 먼저 잠가 같은 대화의 판단은 하나씩 한다. 잠그는 순서: 대화 → 작업(검수 승인일 때) → 결재 → 결과물.
// 카드의 결정(고른 것만 남기기)은 ApprovalService.decide, 수정 요청 · 반려 뒤의 정리는 ChatService.closeByCard.
@Injectable()
export class ChatResultService extends BaseService {
  private static readonly GAVE_UP = 'review_loop_stop';
  private static readonly FIXES: readonly string[] = [
    ChatResult.QA_FIX,
    ChatResult.REVIEW_FIX,
    ChatResult.ACCEPT_FIX,
  ];

  constructor(
    db: Database,
    private readonly skills: SkillQuery,
    private readonly checks: ActionChecks,
    private readonly lookups: Lookups,
  ) {
    super(db);
  }

  /**
   * 작업 하나가 바뀌었다(taskId), 또는 대화의 결재가 바뀌었다(chatId: 작업에 묶이지 않은 앱 화면 공개).
   * 대화의 일이 아니면 아무것도 하지 않는다. 두 번 불려도 같다 (카드는 대화마다 하나, 일은 request_id로 하나)
   */
  async settle(
    actor: Actor,
    spaceId: string,
    taskId: string | null,
    chatOfEvent: string | null = null,
  ): Promise<void> {
    if (!(actor instanceof SystemActor)) throw new Forbidden('system');
    const chatId =
      chatOfEvent ??
      (taskId ? await this.transaction((tx) => new TaskRepository(tx).chatOf(taskId)) : null);
    if (chatId === null) return;
    const prompts = await this.skills.prompts(actor, spaceId);
    const now = new Date();
    await this.transaction(async (tx) => {
      const chats = new ChatRepository(tx);
      const chat = await chats.lock(spaceId, chatId);
      // 휴지통의 대화(2026-11-19 휴지통 A)는 다시 맡기거나 카드를 만들지 않는다
      if (chat.agentId === null || chat.trashed || (await chats.busy(chat))) return;
      const approvals = new ApprovalRepository(tx);
      const outputs = new OutputRepository(tx);
      const tasks = new TaskRepository(tx);
      const agents = await new AgentRepository(tx).all(spaceId);
      const partner = agents.find((a) => a.id === chat.agentId);
      // 검수 승인이면 승인한 결재를 기다리던 작업을 이어야 해서 작업을 결재보다 먼저 잠근다
      const held = new Map<string, Task>();
      if (partner?.reviewerApproves)
        for (const id of await approvals.uncardedTasks(chat.id))
          held.set(id, await tasks.lock(spaceId, id));
      await this.offerPosts(actor, approvals, await chats.chatTaskIds(chat), chat, now);
      const actions = await approvals.lockUncarded(chat.id);
      const open = await approvals.lockOpenCard(chat.id);
      const made = await outputs.uncardedInChat(spaceId, chat.id);
      const turn = await chats.turnState(chat);
      const previous = await chats.previousTurns(chat, spaceId);
      const reviewer = agents.find((a) => a.id === partner?.reviewerId && !a.deleted) ?? null;
      // 받을 것: 대표가 회차에 정한 값, 없으면 대화의 값 (O-3, TurnDeliver).
      // 받을 것이 있어도 그 동작의 대상을 가진 모듈이 짚는 빠진 점 (2차 6단계: 메뉴에 올리지 않은 글의 발행)
      const deliver = TurnDeliver.effective(turn.payload, chat.deliver);
      const problems = deliver
        ? await this.checks.problemsOf(
            actor,
            actions.map((a) => ({ action: a.action, targetId: a.targetId })),
          )
        : [];
      // 비공개 앱의 앱 코드는 결재 없이 보여서 이번 회차의 끝난 앱 코드 일을 본다 (스토어 2-6)
      const order = ChatResult.countsMade(deliver);
      const orders = order !== null && (await chats.madeAppCode(chat)) ? [order] : [];
      const missing =
        ChatResult.missing(
          deliver,
          actions.map((a) => a.action),
          made.map((o) => o.name),
          orders,
        ) ?? (problems.length > 0 ? deliver : null);
      const items = actions.length + made.length;
      const gated = ReviewLoop.gated(items, missing !== null);
      // 검토자: 대표의 검토자 짝, 없으면 멈추지 않은 검토 에이전트. 아무도 없으면 2단계를 하지 못해 통과하지 못한 채 카드로
      const checker =
        reviewer ??
        (gated
          ? (agents.find((a) => a.preset === 'reviewer' && !a.deleted && !a.paused) ?? null)
          : null);
      const before = ReviewLoop.roundsIn(previous);
      const answer = ChatResult.textOf(turn.result);
      const checks = gated ? await chats.turnChecks(chat) : [];
      const qa = ReviewLoop.qaOf(checks);
      const afterDeploy = ReviewLoop.afterDeployOf(checks);
      const review =
        turn.review_status === Task.DONE
          ? ChatReview.parse(ChatResult.textOf(turn.review_result))
          : null;
      const accept =
        turn.accept_status === Task.DONE
          ? ModaCheck.acceptOf(ChatResult.textOf(turn.accept_result), answer)
          : null;
      const roundsMax = partner?.reviewRounds ?? ReviewLoop.ROUNDS_DEFAULT;
      const judged = gated
        ? ReviewLoop.judge({
            root: turn.status,
            missing: ReviewLoop.missingNotes(missing, problems),
            qa,
            afterDeploy,
            reviewer: checker !== null,
            reviewStatus: turn.review_status,
            review,
            acceptStatus: turn.accept_status,
            accept,
            before,
            roundsMax,
            replanned: ReviewLoop.replannedIn(previous),
          })
        : null;
      // 이 회차가 기다리는 카드에 실렸거나, 실린 카드를 이미 정했다 (O-3: 승인한 결재를 기다리던 회차가 끝난 뒤)
      const carded =
        (open !== null && open.targetVersion === chat.turns) ||
        (await approvals.cardDecided(chat.id, chat.turns));
      const step = ChatResult.next({ items, carded, gate: judged?.step ?? null });
      const look = { goal: chat.goal, message: turn.instruction ?? '', answer: answer || '-' };
      const names = [...actions.map((a) => a.action), ...made.map((o) => o.name)];
      const list = names.map((name) => `- ${name}`).join('\n') || null;
      if (judged && partner && ChatResultService.FIXES.includes(step)) {
        // 떨어진 단계: 그 문제로 다시 맡기고, 고친 회차의 payload에 이번 기록을 남긴다
        const failed = judged.stages.at(-1) as ReviewStage;
        const verdict =
          failed.stage === ReviewLoop.REVIEW
            ? review
            : failed.stage === ReviewLoop.ACCEPT
              ? accept
              : null;
        // 받을 것이 글이면 이 대화의 일이 만든 임시 줄을 실어 새로 만들지 않고 그 줄을 고치게 한다 (2026-12-01, S5c부터 앱 표의 줄)
        const drafts =
          failed.stage === ReviewLoop.QA && missing === 'blog'
            ? await this.lookups.visible('task-rows', actor, await chats.chatTaskIds(chat))
            : new Map<string, string>();
        const round = before.length + 1;
        const message = prompts.fill(
          'result-fix',
          ReviewLoop.fixFields(failed, verdict, round, roundsMax, {
            replan: judged.replan,
            drafts: [...drafts].map(([id, title]) => `- row_id ${id}: ${title}`).join('\n'),
          }),
        );
        const by = failed.stage === ReviewLoop.REVIEW ? ChatResult.BY_REVIEW : failed.stage;
        const how = judged.replan ? ' · 방법을 바꿔' : '';
        const note = `검토 루프 ${round}: ${ReviewLoop.label(failed.stage)} 고칠 것 ${failed.notes.length}개${how} (고치기 ${round}/${roundsMax})`;
        const task = chat.fix(partner, message, previous, now, { by, note });
        task.declare(ReviewLoop.stamp(judged.stages, judged.replan));
        await chats.save(chat);
        await tasks.insertOnce(task);
      } else if (step === ChatResult.REVIEW && checker) {
        // 회차 아래가 따른 스킬의 교훈 (Moida 2 S4c): 검토자가 줄마다 도움 · 해로움을 적는다 (LessonMarks.fromReview)
        const followed = await new SkillLessonRepository(tx).followedInTurn(
          spaceId,
          ChatRequest.turn(chat.id, chat.turns),
        );
        const instruction = prompts.fill('result-review', {
          lessons: followed.map((l) => `- ${l.name}: ${l.body}`).join('\n') || null,
          ...look,
          items: list,
          ...TaskPlan.fields(TaskPlan.inTurns(previous)),
          ...ReviewLoop.lookFields(actions, partner?.reviewerApproves === true),
        });
        const check = chat.review(checker, instruction, now, ReviewLoop.lookAt(actions));
        // 검토는 만든 쪽(대표)과 다른 엔진으로 (2026-11-28): 검토자가 대표와 같은 도구이고 다른 엔진으로 일할 러너가 있으면
        const live = await new RunnerRepository(tx).liveEngines(spaceId, TaskEngine.liveSince(now));
        const other = checker.tool === partner?.tool ? TaskEngine.other(checker.tool, live) : null;
        if (other) check.declare((p) => ({ ...p, runtime: { tool: other } }));
        await tasks.insertOnce(check);
      } else if (step === ChatResult.ACCEPT && partner) {
        // Moda 판단 (3단계): 대표가 완료 조건마다 결과 · 검사 · 검토자의 판정으로 확인하고 다음을 정한다
        const instruction = prompts.fill('result-accept', {
          ...look,
          items: list,
          ...TaskPlan.fields(TaskPlan.inTurns(previous)),
          ...ModaCheck.acceptFields(qa, review, afterDeploy),
          round: String(before.length + 1),
          max: String(roundsMax),
        });
        await tasks.insertOnce(chat.finalCheck(partner, instruction, now));
      } else if (step === ChatResult.CARD) {
        const trail = judged ? ReviewLoop.trail(before, judged.stages, judged.stopped) : null;
        if (items === 0) {
          if (judged) await ChatResultService.sayStopped(tx, chat, judged, now);
          return;
        }
        const rest = trail?.passed
          ? await this.selfApprove(approvals, tasks, held, actions, partner, checker, review, now)
          : actions;
        if (rest.length + made.length === 0) return;
        const card = open ?? Approval.forChat(spaceId, chat.id, chat.partnerId, chat.turns, now);
        if (open) open.grew(chat.turns);
        // 검토 루프의 기록: 통과했는지와 회차마다의 단계 (통과하지 못했으면 카드가 그렇게 보인다)
        if (trail && judged?.step === ChatResult.CARD) card.gated(trail);
        await approvals.save(card);
        for (const action of rest) {
          action.bundleInto(card);
          await approvals.save(action);
        }
        // 다시 맡긴 회차가 있을 때만: 한 회차 안의 같은 이름(다른 팀원이 각자 낸 index.html 등)은 그대로 싣는다
        const replaced = new Set(
          ChatResult.fixesIn(previous) > 0 ? ChatResult.superseded(made).map((o) => o.id) : [],
        );
        for (const output of made) {
          if (replaced.has(output.id)) output.trash(now);
          else output.bundleInto(card.id);
          await outputs.save(output);
        }
      }
    });
  }

  /**
   * 검수 승인 (원칙 7의 예외): 대표가 켰고 루프를 통과했으면 앱 안의 공개(ReviewLoop.SELF_APPROVED)는 2단계의 검토자가 승인한다.
   * 검토자가 올린 결재는 빼고(제 일을 제가 통과시키지 않게), 기다리던 작업은 관리자의 승인과 같게 잇는다. 남은 결재를 돌려준다
   */
  private async selfApprove(
    approvals: ApprovalRepository,
    tasks: TaskRepository,
    held: ReadonlyMap<string, Task>,
    actions: readonly Approval[],
    partner: Agent | undefined,
    checker: Agent | null,
    review: ChatReviewVerdict | null,
    now: Date,
  ): Promise<readonly Approval[]> {
    if (!partner?.reviewerApproves || checker === null) return actions;
    const rest: Approval[] = [];
    for (const action of actions) {
      const task = action.taskId ? held.get(action.taskId) : undefined;
      const mine = ReviewLoop.SELF_APPROVED.includes(action.action);
      if (!mine || action.agentId === checker.id || (action.taskId !== null && !task)) {
        rest.push(action);
        continue;
      }
      action.approveByReviewer(checker.id, review ? ChatReview.line(review) : '-', now);
      await approvals.save(action);
      if (task) {
        action.applyTo(task, now);
        await tasks.save(task);
      }
    }
    return rest;
  }

  /** 실을 것 없이 루프가 멈췄다 (받을 것을 끝내 만들지 못함): 대화에 한 줄, 회차마다 한 번 */
  private static async sayStopped(
    tx: Sql,
    chat: Chat,
    judged: ReviewLoopStep,
    now: Date,
  ): Promise<void> {
    const line = ReviewLoop.stoppedLine(judged);
    if (line === null) return;
    const once = new Idempotency(
      tx,
      chat.spaceId,
      `${chat.id}:${chat.turns}`,
      ChatResultService.GAVE_UP,
    );
    if (await once.previous()) return;
    chat.note(ChatUpdates.REVIEW, line, null, chat.partnerId, now);
    await new ChatRepository(tx).save(chat);
    await once.remember({ stopped: judged.stopped });
  }

  /**
   * 이 대화의 일이 만든 임시 줄(글)에 공개 결재가 없으면 서버가 올린다 (2026-12-01, S5c부터 앱 표의 줄, RowApproval):
   * 같은 트랜잭션에서 아래 lockUncarded가 그 결재를 실을 것으로 보아 받을 것(글)이 채워지고 결과 카드에 실린다.
   * 대화를 잠근 뒤라 같은 글에 두 번 올리지 않는다 (기다리는 결재가 있으면 넘어간다)
   */
  private async offerPosts(
    actor: Actor,
    approvals: ApprovalRepository,
    taskIds: readonly string[],
    chat: { id: string; spaceId: string; partnerId: string },
    now: Date,
  ): Promise<void> {
    const drafts = await this.lookups.visible('task-rows', actor, taskIds);
    const revisions = await this.lookups.visible('task-row-revisions', actor, taskIds);
    const seen = await approvals.publishSeen(chat.spaceId, [...drafts.keys()]);
    for (const { rowId, revision } of RowApproval.due(drafts, revisions, seen))
      await approvals.save(
        RowApproval.forChat(chat, { rowId, label: drafts.get(rowId), revision }, now),
      );
  }
}
