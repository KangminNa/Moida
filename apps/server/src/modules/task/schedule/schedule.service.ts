import { Injectable } from '@nestjs/common';
import {
  Actor,
  Database,
  EntityService,
  Idempotency,
  NoticeKind,
  Notices,
  RuleViolation,
  SettingActor,
  type SettingChangeInput,
  SettingOutcome,
  type Sql,
  type VersionInput,
} from '../../platform';
import { AgentRepository } from '../agent/agent.repository';
import { AgentEdit } from '../agent/agent-edit';
import type { AgentUsage } from '../agent/agent-usage';
import { ApprovalRepository } from '../approval/approval.repository';
import { Chat } from '../chat/chat';
import { ChatRepository } from '../chat/chat.repository';
import { ChatHistory } from '../chat/chat-history.policy';
import { SettingChanges } from '../setting-change/setting-change.policy';
import type { PromptTemplates } from '../skill/prompt-templates';
import { SkillQuery } from '../skill/skill.query';
import type { Task } from '../task/task';
import { TaskRepository } from '../task/task.repository';
import { TaskNotices } from '../task-notices';
import { Schedule } from './schedule';
import type { CreateScheduleInput, UpdateScheduleInput } from './schedule.input';
import { SchedulePolicy } from './schedule.policy';
import { ScheduleRepository } from './schedule.repository';
import { ScheduleEdit } from './schedule-edit';

// 스케줄(자동화 레시피) 쓰기: 주인이 만들고 · 고치고 · 지우고 · 지금 한 번 돌리고, 에이전트가 1분마다 때가 된 것을 돌린다.
// 한 번 돌리기는 어디로에 따라 작업 하나(task) · 대표의 대화 회차 하나(chat, 처음이면 대화를 연다, O-2).
// 작업은 request_id(schedule:<스케줄>:<시각>)로, 회차는 그 요청(payload.chat.requestId)으로 한 번만 생긴다.
// 지시와 지킬 것은 지시문 틀 recipe로 묶는다. 앞 레시피의 일이 끝나면 그 뒤의 레시피가 돈다 (follow, ScheduleFollowHandler).
@Injectable()
export class ScheduleService extends EntityService<Schedule> {
  /** 한 번에 돌리는 수. 남은 것은 다음 차례에 */
  private static readonly BATCH = 50;
  private static readonly CREATE = 'schedule.create';
  private static readonly FOLLOW = 'schedule.follow';
  private static readonly LATE = 'schedule.late';

  constructor(
    db: Database,
    private readonly skills: SkillQuery,
  ) {
    super(db);
  }

  protected store(tx: Sql): ScheduleRepository {
    return new ScheduleRepository(tx);
  }

  async create(actor: Actor, req: CreateScheduleInput): Promise<Schedule> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const now = new Date();
    return this.transaction(async (tx) => {
      const schedules = new ScheduleRepository(tx);
      const once = Idempotency.forActor(tx, actor, req.requestId, ScheduleService.CREATE);
      const before = await once.previous();
      if (before) return schedules.load(spaceId, String(before.scheduleId));
      const schedule = await new ScheduleEdit(tx, spaceId).open(req, now);
      await schedules.save(schedule);
      await once.remember({ scheduleId: schedule.id });
      return schedule;
    });
  }

  async update(actor: Actor, req: UpdateScheduleInput): Promise<Schedule> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    return this.transaction(async (tx) => {
      const schedule = await new ScheduleEdit(tx, spaceId).update(req, new Date());
      await new ScheduleRepository(tx).save(schedule);
      return schedule;
    });
  }

  /** 설정 바꾸기 제안의 미리 해 보기 (2026-11-15 C · D): 관리자의 고치기와 같은 줄(ScheduleEdit)을 지나고 저장하지 않는다 */
  async rehearseSetting(actor: Actor, change: SettingChangeInput): Promise<void> {
    const spaceId = SettingActor.spaceOf(actor);
    await this.transaction(async (tx) => {
      await new ScheduleEdit(tx, spaceId).apply(change, new Date());
    });
  }

  /**
   * 승인한 설정 바꾸기 (2026-11-15 C, SettingApplyHandler): 관리자의 고치기와 같은 줄(ScheduleEdit).
   * 결재마다 한 번만 적용하고 결과(task.setting.changed)를 남긴다. 승인한 뒤 바뀌었으면 실패로 끝난다
   */
  async applySetting(actor: Actor, change: SettingChangeInput): Promise<void> {
    const spaceId = SettingOutcome.spaceOf(actor, change.key);
    await SettingOutcome.settle(
      (work) => this.transaction(work),
      SettingChanges.TOPIC,
      spaceId,
      change.key,
      async (tx) => {
        const schedule = await new ScheduleEdit(tx, spaceId).apply(change, new Date());
        // 대화에서 올라온 결재로 만든 대화 레시피는 그 대화에 묶는다 (O-3, change.key는 결재 id)
        if (change.op === 'create')
          schedule.bindChat((await new ApprovalRepository(tx).load(spaceId, change.key)).chatId);
        await new ScheduleRepository(tx).save(schedule);
      },
    );
  }

  async remove(actor: Actor, req: VersionInput): Promise<void> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    await this.transaction(async (tx) => {
      const schedules = new ScheduleRepository(tx);
      const schedule = await schedules.lock(spaceId, req.id);
      schedule.assertVersion(req.version);
      await schedules.remove(schedule);
    });
  }

  /**
   * 관리자가 누른 "지금 한 번": 하루 한도에 세지 않고 막지도 않는다 (2026-11-20). 앞 작업이 안 끝났어도 만든다 (사람이 고른 것이라).
   * 같은 순간을 두 번 누르면 시각이 달라 작업 둘이 된다 (version이 막는다)
   */
  async runNow(actor: Actor, req: VersionInput): Promise<Task> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const prompts = await this.skills.prompts(actor, spaceId);
    const now = new Date();
    return this.transaction(async (tx) => {
      const schedules = new ScheduleRepository(tx);
      const schedule = await schedules.lock(spaceId, req.id);
      schedule.assertVersion(req.version);
      const slot = schedule.runNow(now);
      await schedules.save(schedule);
      const task = await this.start(tx, schedule, slot, prompts, now);
      if (!task) throw new RuleViolation('이번 차례의 일이 이미 있어요');
      return task;
    });
  }

  /**
   * 때가 된 스케줄을 돌린다 (에이전트가 1분마다). 다음 시각으로 넘기고 일을 만든다. 담당이 멈췄거나 한도로 쉬거나
   * 앞 일(작업 · 대화 회차)이 아직 끝나지 않았으면 5분 뒤로 미루고(한 시간 넘게 늦으면 한 번 알린다), 하루 한도에
   * 닿았으면 건너뛴다. 만든 작업 수를 돌려준다
   */
  async runDue(actor: Actor): Promise<number> {
    actor.assertOwnerOrSystem();
    const now = new Date();
    return this.transaction(async (tx) => {
      const schedules = new ScheduleRepository(tx);
      const due = await schedules.lockDue(now, ScheduleService.BATCH);
      const usage = new Map<string, readonly AgentUsage[]>();
      const prompts = new Map<string, PromptTemplates>();
      let made = 0;
      for (const schedule of due) {
        if (!(await this.ready(tx, schedule, usage, now)) || (await this.busy(tx, schedule))) {
          const late = schedule.postpone(now);
          await schedules.save(schedule);
          if (late) await this.warnLate(tx, schedule, late);
          continue;
        }
        const slot = schedule.fire(now);
        const allowed = schedule.claimRun(now);
        await schedules.save(schedule);
        if (!allowed) {
          await new Notices(tx).post(ScheduleService.skippedNotice(schedule));
          continue;
        }
        const { spaceId } = schedule;
        if (!prompts.has(spaceId)) prompts.set(spaceId, await this.skills.prompts(actor, spaceId));
        if (await this.start(tx, schedule, slot, prompts.get(spaceId) as PromptTemplates, now))
          made += 1;
      }
      return made;
    });
  }

  /**
   * 레시피의 일이 끝났다 (계기 after, ScheduleFollowHandler): 그 뒤에 도는 레시피를 돌린다. 끝난 작업 하나에 한 번만
   * (에이전트가 같은 이벤트를 두 번 넘겨도). 담당이 쉬거나 앞 일이 안 끝났거나 하루 한도면 그 레시피는 이번에 건너뛴다
   */
  async follow(actor: Actor, spaceId: string, taskId: string): Promise<number> {
    actor.assertOwnerOrSystem();
    const prompts = await this.skills.prompts(actor, spaceId);
    const now = new Date();
    return this.transaction(async (tx) => {
      const source = Schedule.sourceOf(await new TaskRepository(tx).doneRequestOf(spaceId, taskId));
      if (source === null) return 0;
      const schedules = new ScheduleRepository(tx);
      const next = await schedules.lockAfter(spaceId, source);
      if (next.length === 0) return 0;
      const once = new Idempotency(tx, spaceId, `follow:${taskId}`, ScheduleService.FOLLOW);
      if (await once.previous()) return 0;
      const usage = new Map<string, readonly AgentUsage[]>();
      let made = 0;
      for (const schedule of next) {
        if (!(await this.ready(tx, schedule, usage, now)) || (await this.busy(tx, schedule)))
          continue;
        const slot = schedule.follow(now);
        await schedules.save(schedule);
        if (slot !== null && (await this.start(tx, schedule, slot, prompts, now))) made += 1;
      }
      await once.remember({ made });
      return made;
    });
  }

  /**
   * 레시피 한 번: 어디로에 따라 작업 하나(task)나 대표의 대화 회차 하나(chat). 처음 도는 대화 레시피는 대화를 열고
   * 기억한다. 받을 것은 회차마다 싣는다 (O-3 · O-4: 대표가 바꾸지 못하고, 레시피를 고쳐도 같은 대화에 이어 쌓인다).
   * 만든 작업, 같은 차례의 일이 이미 있으면 null
   */
  private async start(
    tx: Sql,
    schedule: Schedule,
    slot: Date,
    prompts: PromptTemplates,
    now: Date,
  ): Promise<Task | null> {
    const instruction = prompts.fill('recipe', {
      instruction: schedule.taskInstruction,
      rules: schedule.rules.trim(),
    });
    const tasks = new TaskRepository(tx);
    if (schedule.destination !== Schedule.CHAT) {
      const task = schedule.wake(slot, instruction, now);
      return (await tasks.insertOnce(task)) ? task : null;
    }
    const { spaceId, chatId } = schedule;
    const lead = await new AgentEdit(tx, spaceId).lead(now);
    const chats = new ChatRepository(tx);
    const requestId = schedule.requestIdFor(slot);
    if (chatId === null) {
      // 받을 것은 대화가 아니라 회차마다 싣는다 (O-4): 레시피의 받을 것이 바뀌어도 같은 대화에 이어 쌓인다
      const chat = Chat.open(spaceId, requestId, instruction, now, schedule.place);
      const turn = chat.assign(lead, now, { deliver: schedule.deliver });
      await chats.save(chat);
      schedule.bindChat(chat.id);
      await new ScheduleRepository(tx).save(schedule);
      return (await tasks.insertOnce(turn)) ? turn : null;
    }
    const chat = await chats.lock(spaceId, chatId);
    const previous = await chats.previousTurns(chat, spaceId);
    if (ChatHistory.sentAs(previous.at(-1), requestId)) return null;
    // 대화에 묶인 레시피(O-3)는 그 회차의 받을 것으로 레시피의 받을 것을 싣는다 (대표가 다른 값을 정하지 못한다)
    const turn = chat.send(lead, requestId, instruction, previous, now, {
      deliver: schedule.deliver,
    });
    await chats.save(chat);
    return (await tasks.insertOnce(turn)) ? turn : null;
  }

  /**
   * 담당이 일을 받을 수 있는가 (멈춤 · 한도로 쉼이면 아니다). 담당이 없으면 늘 그렇다 (빌릴 때 자동 배정).
   * 대화로 보내는 레시피는 대표가 맡는다 (O-2): 대표가 아직 없으면 처음 열 때 만든다
   */
  private async ready(
    tx: Sql,
    schedule: Schedule,
    usage: Map<string, readonly AgentUsage[]>,
    now: Date,
  ): Promise<boolean> {
    const { agentId, spaceId } = schedule;
    const chat = schedule.destination === Schedule.CHAT;
    if (agentId === null && !chat) return true;
    if (!usage.has(spaceId)) usage.set(spaceId, await new AgentRepository(tx).usage(spaceId, now));
    const who = usage.get(spaceId)?.find((u) => (chat ? u.agent.lead : u.agent.id === agentId));
    return chat && !who ? true : who?.ready === true;
  }

  /** 앞 일이 아직 끝나지 않았는가: 이 레시피의 작업 · 대화의 마지막 회차 */
  private async busy(tx: Sql, schedule: Schedule): Promise<boolean> {
    const tasks = new TaskRepository(tx);
    const { spaceId, chatId } = schedule;
    if (await tasks.hasOpenRequest(spaceId, schedule.requestPrefix)) return true;
    if (chatId === null) return false;
    const chats = new ChatRepository(tx);
    const chat = await chats.lock(spaceId, chatId);
    return ChatHistory.waiting((await chats.previousTurns(chat, spaceId)).at(-1));
  }

  /**
   * 자동화 건강 검사 (2026-11-20, ECC loop-operator): 레시피가 만든 일이 실패로 끝났다. 그 레시피의 최근
   * FAILING_RUNS번이 모두 실패면 레시피를 끄고 바로 알린다 (사람이 고쳐 다시 켠다). 꺼져 있으면 그대로 (두 번 불려도 같다)
   */
  async checkHealth(actor: Actor, spaceId: string, taskId: string): Promise<boolean> {
    actor.assertOwnerOrSystem();
    return this.transaction(async (tx) => {
      const schedules = new ScheduleRepository(tx);
      const source = Schedule.sourceOf(await schedules.requestOf(spaceId, taskId));
      const found = source === null ? null : await schedules.lockEnabled(spaceId, source);
      if (found === null) return false;
      const recent = await schedules.recentRuns(
        spaceId,
        found.requestPrefix,
        SchedulePolicy.FAILING_RUNS,
      );
      if (!SchedulePolicy.failing(recent)) return false;
      found.stopFailing();
      await schedules.save(found);
      await new Notices(tx).post(ScheduleService.stoppedNotice(found, recent.length));
      return true;
    });
  }

  /** 잇달아 실패해 끈 레시피 (바로 알림) */
  private static stoppedNotice(schedule: Schedule, failed: number) {
    return {
      space_id: schedule.spaceId,
      kind: TaskNotices.SCHEDULE_STOPPED,
      severity: NoticeKind.IMMEDIATE,
      title: `${schedule.title}: ${failed}번 잇달아 실패해 껐어요`,
      body: '실패한 작업의 까닭을 보고 고친 뒤 다시 켜 주세요',
      link: '/admin/schedules',
      group_key: `schedule-stopped:${schedule.id}`,
      data: { scheduleId: schedule.id },
    };
  }

  /** 한 시간 넘게 시작하지 못한 차례를 한 번 알린다 */
  private async warnLate(tx: Sql, schedule: Schedule, slot: Date): Promise<void> {
    const { spaceId } = schedule;
    const once = new Idempotency(tx, spaceId, schedule.requestIdFor(slot), ScheduleService.LATE);
    if (await once.previous()) return;
    await new Notices(tx).post({
      space_id: spaceId,
      kind: TaskNotices.SCHEDULE_LATE,
      severity: NoticeKind.IMMEDIATE,
      title: `${schedule.title}: 한 시간 넘게 시작하지 못했어요`,
      body: '앞 일이 끝나지 않았거나 Moda 에이전트가 쉬는 중이에요. 시작할 수 있으면 바로 돌려요',
      link: '/admin/schedules',
      group_key: `schedule-late:${schedule.id}`,
      data: { scheduleId: schedule.id },
    });
    await once.remember({ late: slot.toISOString() });
  }

  /** 하루 한도로 건너뛴 기록 (기록만). 스케줄마다 한 줄이라 읽기 전까지 쌓이지 않는다 */
  private static skippedNotice(schedule: Schedule) {
    return {
      space_id: schedule.spaceId,
      kind: TaskNotices.SCHEDULE_SKIPPED,
      severity: NoticeKind.LOG,
      title: `${schedule.title}: 오늘 한도(${schedule.dailyMax}번)에 닿아 건너뛰었어요`,
      body: null,
      link: '/admin/schedules',
      group_key: `schedule-skipped:${schedule.id}`,
      data: { scheduleId: schedule.id },
    };
  }

  /**
   * 담당 에이전트 · 목표 · 앞 레시피가 이 공간에 있는가. 목표는 진행 중이어야 한다.
   * 페이지로 보내면 담당이 만들기(make) 권한을 가져야 하고(담당이 없으면 make 에이전트가 자동으로 맡는다),
   * 대화로 보내면 담당이 관리자 바로 아래 에이전트여야 한다. 앞 레시피를 거슬러 올라가 자기가 나오면 고리라 막는다
   */
}
