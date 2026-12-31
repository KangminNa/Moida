import { Injectable } from '@nestjs/common';
import {
  Actor,
  Database,
  EntityService,
  Forbidden,
  HubDevices,
  HubFolders,
  Idempotency,
  RuleViolation,
  SettingActor,
  type SettingChangeInput,
  SettingOutcome,
  type Sql,
  type VersionInput,
} from '../../platform';
import { AgentRepository } from '../agent/agent.repository';
import type { AgentUsage } from '../agent/agent-usage';
import { ApprovalRepository } from '../approval/approval.repository';
import { ChatRepository } from '../chat/chat.repository';
import { ChatHistory } from '../chat/chat-history.policy';
import { RunnerRepository } from '../runner/runner.repository';
import { ScheduleRuns } from '../schedule-run/schedule-runs';
import { SettingChanges } from '../setting-change/setting-change.policy';
import type { PromptTemplates } from '../skill/prompt-templates';
import { SkillQuery } from '../skill/skill.query';
import type { Task } from '../task/task';
import { TaskRepository } from '../task/task.repository';
import { Schedule } from './schedule';
import type { ActScheduleInput, CreateScheduleInput, UpdateScheduleInput } from './schedule.input';
import { SchedulePolicy } from './schedule.policy';
import { ScheduleRepository } from './schedule.repository';
import { ScheduleEdit } from './schedule-edit';
import { ScheduleNotices } from './schedule-notices';
import { ScheduleRequest } from './schedule-request.policy';
import { ScheduleStart } from './schedule-start';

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
  /** 고른 컴퓨터의 앱이 이 안에 일을 물었으면 켜져 있는 것 */
  private static readonly HUB_LIVE_MS = 2 * 60_000;

  constructor(
    db: Database,
    private readonly skills: SkillQuery,
    private readonly folders: HubFolders,
    private readonly hubDevices: HubDevices,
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
      const schedule = await new ScheduleEdit(tx, spaceId, this.folders).open(req, now);
      await schedules.save(schedule);
      await once.remember({ scheduleId: schedule.id });
      return schedule;
    });
  }

  async update(actor: Actor, req: UpdateScheduleInput): Promise<Schedule> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    return this.transaction(async (tx) => {
      const schedule = await new ScheduleEdit(tx, spaceId, this.folders).update(req, new Date());
      await new ScheduleRepository(tx).save(schedule);
      return schedule;
    });
  }

  /** 설정 바꾸기 제안의 미리 해 보기 (2026-11-15 C · D): 관리자의 고치기와 같은 줄(ScheduleEdit)을 지나고 저장하지 않는다 */
  async rehearseSetting(actor: Actor, change: SettingChangeInput): Promise<void> {
    const spaceId = SettingActor.spaceOf(actor);
    await this.transaction(async (tx) => {
      await new ScheduleEdit(tx, spaceId, this.folders).apply(change, new Date());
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
        const schedule = await new ScheduleEdit(tx, spaceId, this.folders).apply(
          change,
          new Date(),
        );
        // 대화에서 올라온 결재로 만든 대화 레시피는 그 대화에 묶는다 (O-3, change.key는 결재 id)
        if (change.op === 'create') {
          const { chatId } = await new ApprovalRepository(tx).load(spaceId, change.key);
          const chat = chatId && (await new ChatRepository(tx).load(spaceId, chatId));
          if (chat) schedule.bornIn(chat.id, chat.view().toJSON().targetHubId);
        }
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
    return this.once(actor, req, null);
  }

  /** Moida 앱의 자동화 목록에서 누른 것 (8r장): 그 컴퓨터의 스케줄만, 관리자의 앱에서만. 지금 한 번 · 켜기 · 끄기 */
  async press(actor: Actor, req: ActScheduleInput): Promise<void> {
    actor.assertCan(Actor.HUB);
    const hubId = await this.hubDevices.hubOf(actor);
    if (hubId === null || actor.ownerId !== null) throw new Forbidden(Actor.HUB);
    if (req.action === 'run') {
      await this.once(actor, req, hubId);
      return;
    }
    const spaceId = actor.requireSpace();
    await this.transaction(async (tx) => {
      const schedules = new ScheduleRepository(tx);
      const schedule = await schedules.lockOn(spaceId, req.id, hubId);
      schedule.assertVersion(req.version);
      schedule.switch(req.action === 'on', new Date());
      await schedules.save(schedule);
    });
  }

  private async once(actor: Actor, req: VersionInput, hubId: string | null): Promise<Task> {
    const spaceId = actor.requireSpace();
    const prompts = await this.skills.prompts(actor, spaceId);
    const now = new Date();
    return this.transaction(async (tx) => {
      const schedules = new ScheduleRepository(tx);
      const schedule = await schedules.lockOn(spaceId, req.id, hubId);
      schedule.assertVersion(req.version);
      const slot = schedule.runNow(now);
      await schedules.save(schedule);
      const task = await new ScheduleStart(tx).start(schedule, slot, prompts, now);
      if (!task) throw new RuleViolation('이번 차례의 일이 이미 있어요');
      return task;
    });
  }

  /**
   * 때가 된 스케줄을 돌린다 (에이전트가 1분마다). 다음 시각으로 넘기고 일을 만든다. 담당이 멈췄거나 한도로 쉬거나
   * 앞 일(작업 · 대화 회차)이 아직 끝나지 않았으면 5분 뒤로 미루고(한 시간 넘게 늦으면 한 번 알린다), 하루 한도에
   * 닿았으면 건너뛴다. 컴퓨터를 고른 스케줄은 그 컴퓨터가 꺼져 있으면 켜질 때까지 1분마다 다시 보고, 정한 시간이
   * 지나거나 다음 차례가 오면 건너뛴다 (8r장). 만든 작업 수를 돌려준다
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
        const live = await this.live(tx, schedule, now);
        const before = schedule.slot;
        if (schedule.giveUp(now)) {
          await schedules.save(schedule);
          await this.skip(
            tx,
            schedule,
            before,
            live ? '제때 시작하지 못했어요' : '컴퓨터가 꺼져 있었어요',
            now,
          );
          continue;
        }
        if (!live) {
          schedule.await(now);
          await schedules.save(schedule);
          continue;
        }
        if (!(await this.ready(tx, schedule, usage, now)) || (await this.busy(tx, schedule))) {
          const late = schedule.postpone(now);
          await schedules.save(schedule);
          if (late)
            await new ScheduleNotices(tx).late(
              schedule,
              late,
              new Idempotency(
                tx,
                schedule.spaceId,
                schedule.requestIdFor(late),
                ScheduleService.LATE,
              ),
            );
          if (before && schedule.slot?.getTime() !== before.getTime())
            await new ScheduleRuns(tx).skip(schedule.runAt(before), '앞 일이 끝나지 않았어요', now);
          continue;
        }
        const slot = schedule.fire(now);
        const allowed = schedule.claimRun(now);
        await schedules.save(schedule);
        if (!allowed) {
          const reason = `오늘 한도(${schedule.dailyMax}번)에 닿았어요`;
          await this.skip(tx, schedule, slot, reason, now);
          continue;
        }
        const { spaceId } = schedule;
        if (!prompts.has(spaceId)) prompts.set(spaceId, await this.skills.prompts(actor, spaceId));
        if (
          await new ScheduleStart(tx).start(
            schedule,
            slot,
            prompts.get(spaceId) as PromptTemplates,
            now,
          )
        )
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
      const source = ScheduleRequest.sourceOf(
        await new TaskRepository(tx).doneRequestOf(spaceId, taskId),
      );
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
        if (slot !== null && (await new ScheduleStart(tx).start(schedule, slot, prompts, now)))
          made += 1;
      }
      await once.remember({ made });
      return made;
    });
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

  /** 고른 컴퓨터의 앱이 켜져 있고 일을 받는가 (에이전트 프로세스라 연결이 아니라 러너의 마지막 물음으로 본다). 서버면 늘 */
  private async live(tx: Sql, { spaceId, hubId }: Schedule, now: Date): Promise<boolean> {
    if (hubId === null) return true;
    const since = new Date(now.getTime() - ScheduleService.HUB_LIVE_MS);
    return (await new RunnerRepository(tx).liveEngines(spaceId, since, hubId)).length > 0;
  }

  /** 건너뛴 차례를 기록하고 알림에 남긴다 */
  private async skip(tx: Sql, schedule: Schedule, slot: Date | null, reason: string, now: Date) {
    if (slot && (await new ScheduleRuns(tx).skip(schedule.runAt(slot), reason, now)))
      await new ScheduleNotices(tx).skipped(schedule, `${reason}. 이번은 건너뛰었어요`);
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
      const source = ScheduleRequest.sourceOf(await schedules.requestOf(spaceId, taskId));
      const found = source === null ? null : await schedules.lockEnabled(spaceId, source);
      if (found === null) return false;
      const recent = await schedules.recentRuns(
        spaceId,
        found.requestPrefix,
        SchedulePolicy.FAILING_RUNS,
      );
      if (!SchedulePolicy.failing(recent)) return false;
      found.switch(false, new Date());
      await schedules.save(found);
      await new ScheduleNotices(tx).stopped(found, recent.length);
      return true;
    });
  }
}
