import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseService,
  Database,
  Forbidden,
  Idempotency,
  type Sql,
  SystemActor,
} from '../../platform';
import { AgentRepository } from '../agent/agent.repository';
import { Approval } from '../approval/approval';
import { ApprovalRepository } from '../approval/approval.repository';
import { DecisionLog } from '../decision/decision-log';
import { OutputRepository } from '../output/output.repository';
import type { ProjectRun } from '../project-run/project-run';
import { ProjectRunLoop } from '../project-run/project-run-loop';
import { RunnerRepository } from '../runner/runner.repository';
import { ServiceQueue } from '../service/service-queue';
import type { ServiceRun } from '../service/service-run';
import { SkillQuery } from '../skill/skill.query';
import { SkillLessonRepository } from '../skill-lesson/skill-lesson.repository';
import { Task } from '../task/task';
import { TaskRepository } from '../task/task.repository';
import { TaskEngine } from '../task/task-engine.policy';
import { TaskPlan } from '../task/task-plan.policy';
import type { Chat } from './chat';
import { ChatRepository } from './chat.repository';
import type { ReviewStage, ReviewTrail } from './chat.view';
import type { ChatTurnRow } from './chat-history.policy';
import { ChatRequest } from './chat-request.policy';
import { ChatResult } from './chat-result.policy';
import { ChatReview } from './chat-review.policy';
import { ChatUpdates } from './chat-update.policy';
import { ChatWithdraw } from './chat-withdraw';
import { ModaCheck } from './moda-check.policy';
import { ReviewLoop, type ReviewLoopStep } from './review-loop.policy';
import { TurnDeliver } from './turn-deliver.policy';

// 결과 결재 (2차 2단계 · 기획서 결정 2026-11-14) + 검토 루프 하나 (Moda 2 S4a, 2026-12-02 C안): 대화의 일이 바뀔 때마다
// (작업 상태 · 결재 요청) 회차가 가라앉았는지 보고 다음 하나를 한다. 짧은 답만 낸 회차는 아무것도 하지 않는다.
// 실을 것이 있거나 받을 것이 빠진 회차는 검토 루프(ReviewLoop): 1 기계 검사(받을 것 · 러너 검사) →
// 2 검토 점수(검토자, 다른 엔진) → 3 Moda 판단. 떨어지면 그 문제로 다시 맡기고(result-fix) 고친 회차를 1부터 본다.
// 통과하면 결과 카드 하나 (검수 승인 · 앱 안의 공개는 2026-12-05 S9에 앱과 함께 없앴다).
// 끝내 통과하지 못하면 남은 문제와 함께 카드로, 실을 것이 없으면 대화에 한 줄.
// 카드에 실을 때 같은 이름의 결과물은 마지막 것만 싣고 앞의 것은 휴지통으로 (다시 맡긴 회차가 고쳐 낸 것).
// 카드 · 실린 결재 · 결과물은 함께 바뀌어야 해서 같은 트랜잭션에서 여러 묶음을 쓴다 (ApprovalService와 같은 까닭).
// 대화를 먼저 잠가 같은 대화의 판단은 하나씩 한다. 잠그는 순서: 대화 → 결재 → 결과물.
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
  ) {
    super(db);
  }

  /**
   * 작업 하나가 바뀌었다(taskId), 또는 대화의 결재가 바뀌었다(chatId: 작업에 묶이지 않은 결재).
   * 대화의 일이 아니면 아무것도 하지 않는다. 두 번 불려도 같다 (카드는 대화마다 하나, 일은 request_id로 하나)
   */
  async settle(
    actor: Actor,
    spaceId: string,
    taskId: string | null,
    chatOfEvent: string | null = null,
  ): Promise<void> {
    SystemActor.require(actor);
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
      const actions = await approvals.lockUncarded(chat.id);
      const open = await approvals.lockOpenCard(chat.id);
      const made = await outputs.uncardedInChat(spaceId, chat.id);
      const turn = await chats.turnState(chat);
      const previous = await chats.previousTurns(chat, spaceId);
      const paired = agents.find((a) => a.id === partner?.reviewerId && !a.deleted) ?? null;
      // 받을 것: 대표가 회차에 정한 값, 없으면 대화의 값 (O-3, TurnDeliver)
      const deliver = TurnDeliver.effective(turn.payload, chat.deliver);
      const missing = ChatResult.missing(
        deliver,
        actions.map((a) => a.action),
        made.map((o) => o.name),
      );
      const items = actions.length + made.length;
      // 바깥 요청의 대화는 글 답도 검토 루프를 지난다: 답 모양은 1단계, 요청의 조건은 2 · 3단계의 기준 (docs/바깥연결.md 3장)
      const service = await new ServiceQueue(tx).runOf(chat);
      // 끝까지 모드의 대화(2026-12-11)도 늘 검토하고, 회차 안에서는 고치지 않는다: 다음 회차가 고친다 (ProjectRunLoop)
      const loop = new ProjectRunLoop(tx);
      const run = await loop.runOf(chat);
      const gated = ReviewLoop.gated(items, missing !== null) || service !== null || run !== null;
      // 검토자: 대표의 검토자 짝(멈췄으면 2단계 없음), 짝이 없으면 Moda 자신 (2026-12-14 Moda 하나: 다른 엔진으로 일할 러너가 있으면 그 엔진으로, 아래)
      const checker = partner?.reviewerId
        ? paired && !paired.paused
          ? paired
          : null
        : gated && partner && !partner.paused && !partner.deleted
          ? partner
          : null;
      const before = ReviewLoop.roundsIn(previous);
      const answer = ChatResult.textOf(turn.result);
      const checks = gated ? await chats.turnChecks(chat) : [];
      const qa = [...ReviewLoop.qaOf(checks), ...(service?.answerProblems(answer) ?? [])];
      const afterDeploy = ReviewLoop.afterDeployOf(checks);
      const review =
        turn.review_status === Task.DONE
          ? ChatReview.parse(ChatResult.textOf(turn.review_result))
          : null;
      const accept =
        turn.accept_status === Task.DONE
          ? ModaCheck.acceptOf(ChatResult.textOf(turn.accept_result), answer)
          : null;
      const roundsMax = run ? 1 : (partner?.reviewRounds ?? ReviewLoop.ROUNDS_DEFAULT);
      const judged = gated
        ? ReviewLoop.judge({
            root: turn.status,
            missing: ReviewLoop.missingNotes(missing),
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
      // 바깥 요청의 대화(2026-12-07): 카드 대신 그 답으로 요청을 끝낸다 (바깥 요청은 관리자의 승인을 받지 않는다)
      if (step === ChatResult.CARD || step === ChatResult.NONE) {
        const trail = judged ? ReviewLoop.trail(before, judged.stages, judged.stopped) : null;
        if (await new ServiceQueue(tx).settle(chat, turn, trail, prompts, now)) return;
        if (await loop.settle(chat, partner, turn, trail, previous, prompts, now)) return;
      }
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
        const round = before.length + 1;
        // 회차들의 기록을 함께 싣는다: 다음 회차는 지금까지 가장 나은 회차에서 이어서 고친다 (2026-12-08)
        const message = prompts.fill(
          'result-fix',
          ReviewLoop.fixFields(failed, verdict, round, roundsMax, {
            replan: judged.replan,
            history: ReviewLoop.history([...before, judged.stages]),
          }),
        );
        const by = failed.stage === ReviewLoop.REVIEW ? ChatResult.BY_REVIEW : failed.stage;
        const how = judged.replan ? ' · 방법을 바꿔' : '';
        const note = `검토 루프 ${round}: ${ReviewLoop.label(failed.stage)} 고칠 것 ${failed.notes.length}개${how} (회차 ${round + 1}/${roundsMax})`;
        // 승인만 기다리는 회차: 피드백을 사람에게 묻지 않고 기다리는 승인 · 일을 거둔 뒤 고친다 (결과만 승인, 2026-12-07)
        const waited = turn.status === Task.WAITING;
        if (waited)
          await new ChatWithdraw(tx).openWork(
            spaceId,
            chat.id,
            { approvals: actions, card: false },
            now,
          );
        const history = waited ? await chats.previousTurns(chat, spaceId) : previous;
        const task = chat.fix(partner, message, history, now, { by, note });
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
          ...ChatResultService.plan(service, run, previous),
        });
        const check = chat.review(checker, instruction, now);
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
          ...ChatResultService.plan(service, run, previous),
          ...ModaCheck.acceptFields(qa, review, afterDeploy),
          round: String(before.length + 1),
          max: String(roundsMax),
          history: ReviewLoop.history(before),
        });
        await tasks.insertOnce(chat.finalCheck(partner, instruction, now));
      } else if (step === ChatResult.CARD) {
        const trail = judged ? ReviewLoop.trail(before, judged.stages, judged.stopped) : null;
        if (items === 0) {
          if (judged) await ChatResultService.sayStopped(tx, chat, judged, now);
          return;
        }
        if (actions.length + made.length === 0) return;
        const card = open ?? Approval.forChat(spaceId, chat.id, chat.partnerId, chat.turns, now);
        if (open) open.grew(chat.turns);
        // 검토 루프의 기록: 통과했는지와 회차마다의 단계 (통과하지 못했으면 카드가 그렇게 보인다)
        if (trail && judged?.step === ChatResult.CARD) card.gated(trail);
        await approvals.save(card);
        // 이 요청의 판단마다 결과 점수 (판단 기록, 2026-12-09)
        await new DecisionLog(tx).scoreChat(spaceId, chat.id, trail, now);
        for (const action of actions) {
          action.bundleInto(card);
          await approvals.save(action);
        }
        // 다시 맡긴 회차가 있을 때만: 한 회차 안의 같은 이름(다른 팀원이 각자 낸 index.html 등)은 그대로 싣는다
        // 여러 회차를 돌았으면 가장 나은 회차의 결과물을 싣는다 (그 뒤 회차의 같은 이름은 휴지통, 2026-12-08)
        const upTo = ChatResultService.bestBoundary(trail, previous);
        const replaced = new Set(
          ChatResult.fixesIn(previous) > 0
            ? ChatResult.superseded(made, upTo).map((o) => o.id)
            : [],
        );
        for (const output of made) {
          if (replaced.has(output.id)) output.trash(now);
          else output.bundleInto(card.id);
          await outputs.save(output);
        }
      }
    });
  }

  /** 검토 · Moda 판단 틀의 계획 자리: 바깥 요청의 조건 · 끝까지 모드의 review 줄을 앞에 더한다 */
  private static plan(
    service: ServiceRun | null,
    run: ProjectRun | null,
    previous: readonly ChatTurnRow[],
  ) {
    const plan = TaskPlan.fields(TaskPlan.inTurns(previous));
    return ServiceQueue.planFields(service, ProjectRunLoop.planFields(run, plan));
  }

  /**
   * 가장 나은 회차가 마지막이 아니면 그 다음 회차 작업의 id (그 뒤 결과물은 싣지 않는다). 회차 작업과 기록의 수가
   * 어긋나면(설정 바꾸기로 이어진 회차 등) null: 마지막 것을 싣는다
   */
  private static bestBoundary(
    trail: ReviewTrail | null,
    previous: readonly ChatTurnRow[],
  ): string | null {
    const best = trail?.best ?? null;
    if (trail === null || best === null || best >= trail.rounds.length - 1) return null;
    const turns = ReviewLoop.turnsIn(previous);
    if (turns.length !== trail.rounds.length) return null;
    return turns[best + 1]?.id ?? null;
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
}
