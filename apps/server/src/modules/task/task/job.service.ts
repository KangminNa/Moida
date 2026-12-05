import { Injectable } from '@nestjs/common';
import {
  Actor,
  BaseService,
  ChangeStream,
  Database,
  Forbidden,
  Idempotency,
  SecretBox,
  type Sql,
  ValueList,
} from '../../platform';
import type { Agent } from '../agent/agent';
import { AgentRepository } from '../agent/agent.repository';
import { AiLoginRepository } from '../ai/ai-login.repository';
import { Engines } from '../ai/engines';
import { Approval } from '../approval/approval';
import { ApprovalRepository } from '../approval/approval.repository';
import { ChatUpdateQuery } from '../chat/chat-update.query';
import { ConfigTrials } from '../config-trial/config-trial.policy';
import { ConfigTrialRepository } from '../config-trial/config-trial.repository';
import { ExternalToolQuery } from '../external-tool/external-tool.query';
import { HookQuery } from '../hook/hook.query';
import { OutputQuery } from '../output/output.query';
import { ProfileNoteQuery } from '../profile/profile-note.query';
import { ProjectQuery } from '../project/project.query';
import { RunnerRepository } from '../runner/runner.repository';
import { PromptTemplates } from '../skill/prompt-templates';
import { RepoSkillGateway } from '../skill/repo-skill.gateway';
import { SkillRepository } from '../skill/skill.repository';
import type { SkillPackage } from '../skill/skill-package';
import { SkillUseQuery } from '../skill-use/skill-use.query';
import { PLAN_USAGE_TOOL, type RunnerRow } from '../task.tables';
import { PlanUsage } from '../usage/plan-usage';
import { PlanUsageRepository } from '../usage/plan-usage.repository';
import { RunUsageRepository } from '../usage/run-usage.repository';
import { WorkItemQuery } from '../work-item/work-item.query';
import { AiTestResult } from './ai-test-result';
import { type JobView, NextJobsView } from './job.view';
import type { ProgressView } from './job-state.view';
import { LeasePolicy } from './lease.policy';
import { RunRecord } from './run-record';
import { Task } from './task';
import type { NextJobsInput, ReleaseJobInput, ReportProgressInput } from './task.input';
import { TaskQuery } from './task.query';
import { TaskRepository } from './task.repository';
import { TaskEngine } from './task-engine.policy';
import { TaskKinds } from './task-kinds';
import { TaskRoomQuery } from './task-room.query';
import type { TeamRoster } from './team-roster';

// 러너 쪽 작업 쓰기: 빌리기 · 진행 · 끝내기 · 돌려주기(러너), 끝난 임대 되돌리기(에이전트).
// 만들기 · 취소 · 위임은 JobService. 한도 초과처럼 작업과 함께 바뀌는 에이전트 · 결재는 같은 트랜잭션에서 쓴다 (객체설계 9장).
// 잠그는 순서는 어디서나 작업 → 결재 → 에이전트.
@Injectable()
export class JobService extends BaseService {
  /** 칸이 일을 빌릴 때 겹쳐서 건너뛸 수 있는 만큼 더 보는 후보 수 */
  private static readonly CODE_LOOKAHEAD = 20;

  private static readonly REPORT = 'report_progress';
  /** 신호를 놓쳤거나 임대가 끝났을 때를 위해 이 간격으로도 다시 찾는다 */
  private static readonly RECHECK_MS = 5_000;
  private static readonly RECLAIM_BATCH = 50;

  constructor(
    db: Database,
    private readonly box: SecretBox,
    private readonly changes: ChangeStream,
    private readonly repoSkills: RepoSkillGateway,
    private readonly outputs: OutputQuery,
    private readonly chats: ChatUpdateQuery,
    private readonly tools: ExternalToolQuery,
    private readonly progress: TaskQuery,
    private readonly skillUses: SkillUseQuery,
    private readonly profile: ProfileNoteQuery,
    private readonly projects: ProjectQuery,
    private readonly workItems: WorkItemQuery,
    private readonly hooks: HookQuery,
    private readonly rooms: TaskRoomQuery,
  ) {
    super(db);
  }

  /**
   * 러너가 일을 빌린다. 없으면 waitSeconds까지 기다리다가 일이 생기면 바로 돌려준다 (트랜잭션 밖에서 기다린다).
   * 물을 때마다 러너가 닿은 때를 남긴다. 주인이 일 받기를 꺼 둔 러너에게는 빈 목록이다 (러너는 켜진 채로 쉰다)
   */
  async next(actor: Actor, req: NextJobsInput): Promise<NextJobsView> {
    actor.assertCan(Actor.RUN);
    const [spaceId, runnerId, sandbox] = JobService.runnerAt(actor);
    const deadline = Date.now() + req.waitSeconds * 1000;
    for (;;) {
      const runner = await this.transaction((tx) =>
        new RunnerRepository(tx).seen(spaceId, runnerId, new Date(), sandbox, req.browser),
      );
      const jobs = runner.accepting ? await this.lease(actor, runner, req) : [];
      const left = deadline - Date.now();
      // 러너 메뉴에서 정한 동시 자리도 함께 보낸다: 러너가 다음 빌리기부터 그 수로 바꾼다 (2026-11-20)
      if (jobs.length > 0 || left <= 0 || this.changes.closed)
        return new NextJobsView(jobs, runner.concurrency);
      await this.changes.wait(
        (signal) => signal.spaceId === spaceId && signal.topic === Task.CHANGED,
        Math.min(left, JobService.RECHECK_MS),
      );
    }
  }

  /** 진행 보고: 기록을 남기고 임대를 늘린다. 쓴 토큰은 에이전트의 한 달 한도에 더하고, 러너가 본 구독 사용률을 남긴다 */
  async report(actor: Actor, req: ReportProgressInput): Promise<ProgressView> {
    actor.assertCan(Actor.RUN);
    const [spaceId, runnerId] = JobService.runnerAt(actor);
    const now = new Date();
    return this.transaction(async (tx) => {
      const tasks = new TaskRepository(tx);
      const once =
        req.requestId === null
          ? null
          : new Idempotency(tx, runnerId, req.requestId, JobService.REPORT);
      const repeated = (await once?.previous()) ?? null;
      const task = await tasks.lock(spaceId, req.taskId);
      // 다시 보낸 보고도 이 러너가 맡았던 일이어야 한다: 남겨 둔 결과에는 작업 id가 없어서,
      // 확인하지 않으면 옛 request_id에 남의 작업 id를 붙여 그 작업의 상태를 볼 수 있다
      task.assertWorkedBy(runnerId);
      if (repeated === null) {
        task.acceptReport(runnerId, now);
        for (const e of req.events) task.log(e.kind, e.body, e.tokens, now);
        await tasks.saveLease(task);
        await tasks.noteRun(task.id, runnerId, req);
        await this.charge(tx, task, req.tokens, now);
        await this.noteUsage(tx, task, runnerId, req, now);
        await once?.remember({ reported: true });
      }
      // 일하는 동안에는 next_jobs를 부르지 않으므로 진행 보고로 닿은 때를 남긴다 (잠그는 순서의 맨 뒤)
      await new RunnerRepository(tx).seen(spaceId, runnerId, now, actor.inSandbox());
      return task.progressView(await this.agentPaused(tx, task));
    });
  }

  /** 처리하지 못한 일을 돌려준다 */
  async release(actor: Actor, req: ReleaseJobInput): Promise<Task> {
    actor.assertCan(Actor.RUN);
    const [spaceId, runnerId] = JobService.runnerAt(actor);
    return this.transaction(async (tx) => {
      const tasks = new TaskRepository(tx);
      const task = await tasks.lock(spaceId, req.taskId);
      task.release(runnerId, req.reason, new Date());
      await tasks.save(task);
      return task;
    });
  }

  /** 임대가 끝난 작업을 되돌린다 (에이전트가 주기적으로). 되돌린 수를 돌려준다 */
  async reclaim(actor: Actor): Promise<number> {
    actor.assertCan(Actor.RUN);
    return this.transaction((tx) => this.expire(tx, new Date()));
  }

  /** runner: 빌리는 러너의 줄 (기기 id · 칸인지 · 묶인 에이전트를 가를 id) */
  private lease(actor: Actor, runner: RunnerRow, req: NextJobsInput): Promise<readonly JobView[]> {
    const { space_id: spaceId, device_id: runnerId, sandbox } = runner;
    const now = new Date();
    return this.transaction(async (tx) => {
      const tasks = new TaskRepository(tx);
      const agents = new AgentRepository(tx);
      await this.expire(tx, now);
      // 러너가 할 수 있는 일만: 가진 CLI와 쓸 수 있는 로그인 (LeasePolicy). 빌렸다가 돌려주지 않는다
      const logins = new AiLoginRepository(tx);
      const usable = await logins.usableTools(spaceId, now);
      const apiKeyTools = await logins.apiKeyTools(spaceId);
      const running = await tasks.runningAgentTools(spaceId);
      const workTools = LeasePolicy.workTools(req.tools, req.ownLogins, usable, running);
      // 대표가 엔진을 고를 때 볼 수 있게 이 러너가 돌릴 수 있는 엔진을 적는다 (runners.engines, 2026-11-28).
      // 지금 도는 일로 잠깐 막힌 엔진(바뀌는 자격)도 돌릴 수 있는 엔진이라 도는 일을 빼고 센다
      const engines = LeasePolicy.workTools(req.tools, req.ownLogins, usable, []);
      if (engines !== null) await new RunnerRepository(tx).noteEngines(runnerId, engines);
      // 쉬는지는 작업을 잠그기 전에 따진다: 쉬는 에이전트의 일은 빌렸다가 돌려주지 않고 처음부터 건너뛴다
      const usage = await agents.usage(spaceId, now);
      // 다른 러너에 묶인 에이전트의 일은 이 러너가 빌리지 않는다 (자동 배정도 그 에이전트를 고르지 않는다). 칸은 칸의 일만이라 묶임을 보지 않는다
      const able = usage
        .filter((u) => u.ready && u.agent.runsOn(runner.id, sandbox))
        .map((u) => u.agent);
      // 담당 없는 일은 도구가 맞는 에이전트만 집는다. 담당이 있는 일은 그 일의 엔진(고른 엔진 · 에이전트의 도구)으로 거른다 (lockNext)
      const ready = able.filter((a) => workTools === null || workTools.includes(a.tool));
      const live = await new RunnerRepository(tx).liveEngines(spaceId, TaskEngine.liveSince(now));
      const roster = await agents.roster(spaceId, usage, now, live);
      const jobs: JobView[] = [];
      // 칸: 공간을 잠그고(두 칸이 동시에 겹치는 일을 받지 않게) 저장소를 쥔 code 작업과 겹치는 일은 건너뛴다.
      // 건너뛸 수 있으니 후보를 넉넉히 잠근다
      if (sandbox) await tasks.lockCodeLeasing(spaceId);
      const held = sandbox
        ? (await tasks.holdingCode(spaceId)).flatMap((t) => t.codeScope ?? [])
        : [];
      const look = sandbox ? req.limit + JobService.CODE_LOOKAHEAD : req.limit;
      const pool = { ready, able, work: workTools ?? Engines.names() };
      const testTools = LeasePolicy.testTools(req.tools, usable);
      const picked = await tasks.lockNext(spaceId, pool, look, {
        testTools,
        ...req.leaseFilter,
        sandbox,
      });
      const busy = [...running];
      const skills = new SkillRepository(tx);
      // 일의 스킬은 시범 중이면 그 일의 몫에 따라 시범 판 (Moda 2 S4c, SkillPilot)
      const packageOf = (name: string, taskId: string | null = null) =>
        skills.current(spaceId, name, this.repoSkills.get(name), taskId);
      // 지시문 틀(moida-runner)의 지금 판: 에이전트의 일마다 함께 보내고 실행 기록에 남긴다
      const prompts = picked.length > 0 ? await packageOf(PromptTemplates.SKILL) : null;
      // 설정 견주기 (docs/운영.md 13.5 P7): 시범 중인 견주기의 몫이면 그 설정으로 (ConfigTrials.withPilot)
      const pilots = picked.length > 0 ? await new ConfigTrialRepository(tx).piloting(spaceId) : [];
      for (const task of picked) {
        if (jobs.length >= req.limit) break;
        const scope = task.codeScope;
        if (scope && held.some((h) => h.overlaps(scope))) continue;
        // 담당을 정하지 않은 일은 그 일의 권한이 있는 에이전트 중 가장 먼저 만든, 일을 받을 수 있는 에이전트가 맡는다.
        // 대표(O-2)는 대화만 맡는다: 담당 없는 일을 집어 가지 않는다
        const worker = task.agentId
          ? able.find((a) => a.id === task.agentId)
          : ready.find((a) => !a.lead && task.doableWith(a.scopes));
        const agent = task.agentless ? null : worker;
        if (agent === undefined) continue;
        const engine = agent ? task.toolFor(agent.tool) : null;
        if (engine !== null && workTools !== null && !workTools.includes(engine)) continue;
        if (engine !== null && !LeasePolicy.canStart(engine, req.ownLogins, busy)) continue;
        // 남에게 여는 일(검색 글 쓰기)은 서버의 API 키 로그인으로만: 러너의 자기 로그인 · 구독은 쓰지 않는다 (원칙 9)
        if (TaskKinds.paidByKey(task) && !LeasePolicy.paidBy(engine, req.ownLogins, apiKeyTools))
          continue;
        if (engine !== null) busy.push(engine);
        if (scope) held.push(scope);
        task.lease(runnerId, agent?.id ?? null, now);
        const trial = agent
          ? ConfigTrials.mark((f) => task.declare(f), task.id, agent, pilots)
          : null;
        const skill = task.skill === null ? null : await packageOf(task.skill, task.id);
        // 지시문 틀을 견주는 일(P7)이면 그 판
        const tried =
          trial?.kind === 'prompt'
            ? await skills.packageAt(spaceId, PromptTemplates.SKILL, Number(trial.candidate))
            : null;
        const prompt = tried ?? (agent || task.writesNote ? prompts : null);
        const cli = req.cliVersions.get(engine ?? task.toolFor(null) ?? '') ?? null;
        const record = new RunRecord(agent ?? null, skill, prompt, req.runnerBuild, cli);
        task.recordRun(runnerId, record, now);
        await tasks.save(task);
        const extra = trial?.kind === 'connector' ? trial.candidate : null;
        const tooling = { extra, localMcp: req.localMcp };
        const view = await this.jobOf(actor, tx, task, agent, roster, skill, prompt, tooling);
        jobs.push(view.withRun(record.jobView(await tasks.runBefore(task.addedRun))));
      }
      return jobs;
    });
  }

  /**
   * 빌려 준 일 하나. 목표 사슬, 바로 아래 팀(팀원 정보), 깨어난 일이면 하위 작업의 결과와 그 결과물, 스킬의 지금 판을 함께 싣는다
   */
  private async jobOf(
    actor: Actor,
    tx: Sql,
    task: Task,
    agent: Agent | null,
    roster: TeamRoster,
    skill: SkillPackage | null,
    prompt: SkillPackage | null,
    tooling: { extra: string | null; localMcp: boolean },
  ): Promise<JobView> {
    const children = await new TaskRepository(tx).children(task.id);
    const ids = children.map((c) => c.id);
    const made = await this.outputs.madeBy(actor, ids);
    // 끝나지 않은 하위 작업의 최근 진행 기록 (2026-11-20): 깨어난 팀장이 어디까지 됐는지 보고 나눠 맡긴다
    const open = children.filter((c) => c.open).map((c) => c.id);
    const view = task.jobView(agent, this.box, roster, children, skill?.jobView() ?? null);
    view.withOutputs(made).withProgress(await this.progress.progressOf(actor, open));
    view.withChat(await this.chats.forJob(actor, task.id));
    // 나에 대한 기록 (Moida 2 S4b): 모든 에이전트의 일 맨 앞에 (끝내지 않은 줄)
    // 훅 (docs/운영.md D28 · 13.5 P5): Moida 전체와 그 프로젝트의 훅 (저장소 파일의 훅은 러너가 직접 읽는다)
    if (agent) {
      const projectId = await this.projects.idOfTask(actor, task.id);
      view.withProfile(
        await this.profile.forJob(actor, task.spaceId),
        await this.projects.forJob(actor, task.id),
        await this.hooks.forJob(actor, task.spaceId, projectId),
      );
    }
    // 일감 (P3): 이 일이 가리키는 열린 일감 (단계 · 완료 조건)
    if (agent) view.withWorkItem(await this.workItems.forJob(actor, task.id));
    // 작업장의 작업 (W3a): 이 일이 가리키는 작업의 기억과 지난번 이후 바뀐 것 (workshop이 등록한 읽기)
    if (agent) view.withRoom(await this.rooms.forJob(actor, task.spaceId, task.id));
    // 역할마다 스킬을 키운다 (2026-11-28): 에이전트가 더 고를 스킬 (자기 역할 것을 점수순으로 먼저, 대표는 맡기기만 해서 뺀다)
    if (agent && !agent.lead)
      view.withSkillChoices(
        await this.skillUses.forJob(actor, task.spaceId, agent.preset, task.skill),
      );
    // 외부 도구 (2차 7단계): 이 에이전트에게 허락한 것만, 토큰은 여기서 풀려 이 일과 함께만 나간다.
    // 커넥터를 견주는 일(P7)이면 그 커넥터 하나를 더한다
    // 로컬(npm) 커넥터는 띄울 수 있다고 알린 러너(내 컴퓨터)에게만: 서버 러너 · 칸에는 패키지도 환경 변수도 가지 않는다
    const { extra, localMcp } = tooling;
    const tools = await this.tools.forJob(actor, agent, task.checkedToolId, extra, localMcp);
    return view.withPrompt(prompt?.jobView() ?? null).withTools(tools);
  }

  private async expire(tx: Sql, now: Date): Promise<number> {
    const tasks = new TaskRepository(tx);
    const expired = await tasks.lockExpired(now, JobService.RECLAIM_BATCH);
    for (const task of expired) {
      task.expire(now);
      await tasks.save(task);
      await AiTestResult.note(tx, task, now);
    }
    return expired.length;
  }

  /** 쓴 토큰을 한 달 한도에 더한다. 넘기면 에이전트를 멈추고 한도 올리기 결재를 올린다 */
  private async charge(tx: Sql, task: Task, tokens: number, now: Date): Promise<void> {
    if (tokens === 0 || task.agentId === null) return;
    const agents = new AgentRepository(tx);
    const agent = await agents.lock(task.spaceId, task.agentId);
    const used = await agents.usedThisMonth(agent.id, now);
    if (!agent.overLimit(used)) return;
    agent.pause();
    await agents.save(agent);
    await new ApprovalRepository(tx).save(Approval.raiseLimit(agent, used, now));
  }

  /**
   * 구독 사용률과 이 실행의 쪼갠 사용량(2026-12-01 비용 보기)을 남긴다. 어느 도구의 값인지는 러너의 말이 아니라
   * 작업이 정한다 (엔진을 고른 일은 그 엔진, 2026-11-28). 구독 사용률은 에이전트의 일만 · 모르는 창은 뺀다
   */
  private async noteUsage(
    tx: Sql,
    task: Task,
    runnerId: string,
    req: ReportProgressInput,
    now: Date,
  ): Promise<void> {
    if (req.planUsage.length === 0 && req.runUsage === null) return;
    const agentTool =
      task.agentId === null
        ? null
        : (await new AgentRepository(tx).load(task.spaceId, task.agentId)).tool;
    const tool = task.toolFor(agentTool);
    if (tool === null) return;
    if (req.runUsage !== null)
      await new RunUsageRepository(tx).save(task.id, runnerId, tool, req.runUsage.usage, now);
    if (agentTool === null || !ValueList.has(PLAN_USAGE_TOOL, tool)) return;
    const seen = PlanUsage.WINDOWS.flatMap((window) => {
      const last = req.planUsage.findLast((p) => p.fields.period === window);
      return last ? [PlanUsage.seen(task.spaceId, tool, last.fields, now)] : [];
    });
    await new PlanUsageRepository(tx).save(seen);
  }

  private async agentPaused(tx: Sql, task: Task): Promise<boolean> {
    if (task.agentId === null) return false;
    return (await new AgentRepository(tx).load(task.spaceId, task.agentId)).paused;
  }

  /** 러너의 공간과 기기 id, 코드 러너 칸인지 (run 권한 기기만 닿는다) */
  static runnerAt(actor: Actor): readonly [string, string, boolean] {
    if (!actor.spaceId || !actor.id) throw new Forbidden(Actor.RUN);
    return [actor.spaceId, actor.id, actor.inSandbox()];
  }
}
