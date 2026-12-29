import { Injectable } from '@nestjs/common';
import {
  Actor,
  BaseService,
  ChangeStream,
  Database,
  Forbidden,
  HubDevices,
  Idempotency,
  type Sql,
  ValueList,
} from '../../platform';
import { AgentRepository } from '../agent/agent.repository';
import { AiLoginRepository } from '../ai/ai-login.repository';
import { Engines } from '../ai/engines';
import { Approval } from '../approval/approval';
import { ApprovalRepository } from '../approval/approval.repository';
import { ChatPauseRepository } from '../chat/chat-pause.repository';
import { ChatSays } from '../chat/chat-says';
import { RunnerRepository } from '../runner/runner.repository';
import { PromptTemplates } from '../skill/prompt-templates';
import { RepoSkillGateway } from '../skill/repo-skill.gateway';
import { SkillRepository } from '../skill/skill.repository';
import { PLAN_USAGE_TOOL, type RunnerRow } from '../task.tables';
import { PlanUsage } from '../usage/plan-usage';
import { PlanUsageRepository } from '../usage/plan-usage.repository';
import { RunUsageRepository } from '../usage/run-usage.repository';
import { AiTestResult } from './ai-test-result';
import type { JobView } from './job.view';
import { NextJobsView } from './job.view';
import { JobContextQuery } from './job-context.query';
import type { ProgressView } from './job-state.view';
import { LeasePolicy } from './lease.policy';
import { PartCopyRepository } from './part-copy.repository';
import { RunRecord } from './run-record';
import { Task } from './task';
import type { NextJobsInput, ReleaseJobInput, ReportProgressInput } from './task.input';
import { TaskRepository } from './task.repository';
import { TaskEngine } from './task-engine.policy';
import { TaskKinds } from './task-kinds';
import { TaskRunRepository } from './task-run.repository';

// 러너 쪽 작업 쓰기: 빌리기 · 진행 · 끝내기 · 돌려주기(러너), 끝난 임대 되돌리기(에이전트).
// 만들기 · 취소 · 위임은 JobService. 한도 초과처럼 작업과 함께 바뀌는 에이전트 · 결재는 같은 트랜잭션에서 쓴다 (객체설계 9장).
// 잠그는 순서는 어디서나 작업 → 결재 → 에이전트.
@Injectable()
export class JobService extends BaseService {
  /** 칸 · 컴퓨터의 앱이 일을 빌릴 때 겹쳐서 건너뛸 수 있는 만큼 더 보는 후보 수 */
  private static readonly LOOKAHEAD = 20;

  private static readonly REPORT = 'report_progress';
  /** 신호를 놓쳤거나 임대가 끝났을 때를 위해 이 간격으로도 다시 찾는다 */
  private static readonly RECHECK_MS = 5_000;
  private static readonly RECLAIM_BATCH = 50;

  constructor(
    db: Database,
    private readonly changes: ChangeStream,
    private readonly hubDevices: HubDevices,
    private readonly repoSkills: RepoSkillGateway,
    private readonly context: JobContextQuery,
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
      // Moida 앱의 러너면 그 컴퓨터(허브): 그 컴퓨터를 대상으로 한 대화의 일만 빌린다 (M2, lockNext의 runsOn).
      // 물을 때마다 다시 본다: 처음 로그인한 앱은 컴퓨터를 알리기(hello) 전에 일부터 묻기도 한다
      const hubId = await this.hubDevices.hubOf(actor);
      const runner = await this.transaction((tx) =>
        new RunnerRepository(tx).seen(
          spaceId,
          runnerId,
          new Date(),
          sandbox,
          JobService.serverBrowser(actor, req),
          hubId,
        ),
      );
      const jobs =
        runner.accepting && JobService.placed(actor, runner)
          ? await this.lease(actor, runner, req)
          : [];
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
      const says = await ChatSays.hold(tx, req.taskId);
      const task = await tasks.lock(spaceId, req.taskId);
      const runs = new TaskRunRepository(tx);
      // 다시 보낸 보고도 이 러너가 맡았던 일이어야 한다: 남겨 둔 결과에는 작업 id가 없어서,
      // 확인하지 않으면 옛 request_id에 남의 작업 id를 붙여 그 작업의 상태를 볼 수 있다.
      // 앞 실행의 보고(over)는 기록과 쓴 토큰만 받는다: 임대는 지금 실행의 것이다
      const over = await runs.isOver(task, runnerId, req.runId);
      if (repeated === null) {
        if (!over) task.acceptReport(runnerId, now);
        for (const e of req.events) task.log(e.kind, e.body, e.tokens, now);
        await tasks.saveLease(task);
        await runs.note(task.id, runnerId, req);
        // 팀원의 일은 팀원의 구독으로 돈다 (O5a): 관리자의 한도 · 구독 사용률에 넣지 않는다
        if (actor.ownerId === null) {
          await this.charge(tx, task, req.tokens, now);
          await this.noteUsage(tx, task, runnerId, req, now);
        }
        await once?.remember({ reported: true });
      }
      // 일하는 동안에는 next_jobs를 부르지 않으므로 진행 보고로 닿은 때를 남긴다 (잠그는 순서의 맨 뒤)
      await new RunnerRepository(tx).seen(spaceId, runnerId, now, actor.inSandbox());
      const say = over ? [] : await says.reported(task, req.heard, now);
      return task.progressView(await this.agentPaused(tx, task), over, say);
    });
  }

  /** 처리하지 못한 일을 돌려준다 */
  async release(actor: Actor, req: ReleaseJobInput): Promise<Task> {
    actor.assertCan(Actor.RUN);
    const [spaceId, runnerId] = JobService.runnerAt(actor);
    return this.transaction(async (tx) => {
      const tasks = new TaskRepository(tx);
      const task = await tasks.lock(spaceId, req.taskId);
      await new TaskRunRepository(tx).assertCurrent(task, runnerId, req.runId);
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

  /** runner: 빌리는 러너의 줄 (기기 id · 칸인지) */
  private lease(actor: Actor, runner: RunnerRow, req: NextJobsInput): Promise<readonly JobView[]> {
    const { space_id: spaceId, device_id: runnerId, sandbox } = runner;
    const now = new Date();
    return this.transaction(async (tx) => {
      const tasks = new TaskRepository(tx);
      const agents = new AgentRepository(tx);
      await this.expire(tx, now);
      // 러너가 할 수 있는 일만: 가진 CLI와 쓸 수 있는 로그인 (LeasePolicy). 빌렸다가 돌려주지 않는다
      const logins = new AiLoginRepository(tx);
      // 팀원의 컴퓨터(O5a)는 서버의 로그인을 쓰지 않는다: 자기 로그인(own_logins)의 엔진만, 관리자의 한도로 쉬지 않는다
      const owner = actor.ownerId;
      const usable = owner ? [] : await logins.usableTools(spaceId, now);
      const apiKeyTools = owner ? [] : await logins.apiKeyTools(spaceId);
      const busy = LeasePolicy.busyOf(
        await tasks.runningAgentTools(spaceId, runnerId),
        req.ownLogins,
      );
      const workTools = LeasePolicy.workTools(req.tools, req.ownLogins, usable, busy);
      // 대표가 엔진을 고를 때 볼 수 있게 이 러너가 돌릴 수 있는 엔진을 적는다 (runners.engines, 2026-11-28).
      // 지금 도는 일로 잠깐 막힌 엔진(바뀌는 자격)도 돌릴 수 있는 엔진이라 도는 일을 빼고 센다
      const engines = LeasePolicy.workTools(req.tools, req.ownLogins, usable, []);
      if (engines !== null) await new RunnerRepository(tx).noteEngines(runnerId, engines);
      // 쉬는지는 작업을 잠그기 전에 따진다: 쉬는 에이전트의 일은 빌렸다가 돌려주지 않고 처음부터 건너뛴다
      const usage = await agents.usage(spaceId, now);
      const able = usage.filter((u) => (owner ? !u.agent.paused : u.ready)).map((u) => u.agent);
      // 담당 없는 일은 도구가 맞는 에이전트만 집는다. 담당이 있는 일은 그 일의 엔진(고른 엔진 · 에이전트의 도구)으로 거른다 (lockNext)
      // 컴퓨터의 앱에 그 AI가 없으면 거기 로그인된 AI로 한다 (Codex만 로그인한 컴퓨터, 2026-12-26)
      const spare = runner.hub_id === null ? [] : req.ownLogins;
      const seat = (wanted: string) => LeasePolicy.seat(wanted, engines, spare);
      const ready = able.filter((a) => workTools?.includes(seat(a.tool) ?? '') ?? true);
      const live = await new RunnerRepository(tx).liveEngines(spaceId, TaskEngine.liveSince(now));
      const roster = await agents.roster(spaceId, usage, now, live);
      const jobs: JobView[] = [];
      // 칸: 공간을 잠그고(두 칸이 동시에 겹치는 일을 받지 않게) 저장소를 쥔 code 작업과 겹치는 일은 건너뛴다.
      // 건너뛸 수 있으니 후보를 넉넉히 잠근다
      if (sandbox) await tasks.lockCodeLeasing(spaceId);
      const held = sandbox
        ? (await tasks.holdingCode(spaceId)).flatMap((t) =>
            t.codeScope ? [{ id: t.id, scope: t.codeScope }] : [],
          )
        : [];
      // 컴퓨터의 앱 (O4a): 한 폴더에서는 한 번에 하나만 돈다. 사본이 준비되지 않은 나눈 일 · 합치는 중인 폴더의 일도 기다린다
      const hubId = runner.hub_id;
      const spots = new PartCopyRepository(tx);
      if (hubId !== null) await spots.lockFolders(hubId);
      const folders = hubId === null ? [] : await spots.heldByFolder(spaceId, hubId);
      const look = sandbox || hubId ? req.limit + JobService.LOOKAHEAD : req.limit;
      const pool = { ready, able, work: workTools ?? Engines.names() };
      const testTools = LeasePolicy.testTools(req.tools, usable);
      // 관리자가 멈춘 대화의 일은 빌려주지 않는다 (2026-12-09)
      const pauses = new ChatPauseRepository(tx);
      const paused = await pauses.heldTaskIds(spaceId);
      const waiting = await pauses.heldDesktop(spaceId, hubId);
      const picked = await tasks.lockNext(spaceId, pool, look, {
        testTools,
        ...req.leaseFilter,
        browser: JobService.serverBrowser(actor, req),
        sandbox,
        held: [...paused, ...folders, ...waiting],
        runsOn: runner.hub_id,
        owner,
      });
      const dirs = hubId === null ? null : await spots.foldersOf(picked.map((t) => t.id));
      const used = new Set<string>();
      const skills = new SkillRepository(tx);
      // 일의 스킬은 시범 중이면 그 일의 몫에 따라 시범 판 (Moda 2 S4c, SkillPilot)
      const packageOf = (name: string, taskId: string | null = null) =>
        skills.current(spaceId, name, this.repoSkills.get(name), taskId);
      // 지시문 틀(moida-runner)의 지금 판: 에이전트의 일마다 함께 보내고 실행 기록에 남긴다
      const prompts = picked.length > 0 ? await packageOf(PromptTemplates.SKILL) : null;
      for (const task of picked) {
        if (jobs.length >= req.limit) break;
        const scope = task.codeScope;
        // 이어서 고치는 일은 그 PR을 연 작업(머지 승인을 기다리는 중)과는 겹쳐도 빌린다: 같은 브랜치를 이어 쓴다
        if (scope && held.some((h) => h.id !== scope.continues && h.scope.overlaps(scope)))
          continue;
        // 담당을 정하지 않은 일은 Moda가 맡는다 (2026-12-14 Moda 하나)
        const worker = task.agentId
          ? able.find((a) => a.id === task.agentId)
          : ready.find((a) => a.lead && task.doableWith(a.scopes));
        const agent = task.agentless ? null : worker;
        if (agent === undefined) continue;
        if (agent) task.declare((p) => TaskEngine.seat(p, agent, seat));
        const engine = agent ? task.toolFor(agent.tool) : null;
        if (engine !== null && workTools !== null && !workTools.includes(engine)) continue;
        if (engine !== null && !LeasePolicy.canStart(engine, busy)) continue;
        // 남에게 여는 일(검색 글 쓰기)은 서버의 API 키 로그인으로만: 러너의 자기 로그인 · 구독은 쓰지 않는다 (원칙 9)
        if (TaskKinds.paidByKey(task) && !LeasePolicy.paidBy(engine, req.ownLogins, apiKeyTools))
          continue;
        const dir = dirs?.get(task.id);
        if (dir !== undefined && used.has(dir)) continue;
        if (dir !== undefined) used.add(dir);
        if (engine !== null) busy.push(engine);
        if (scope) held.push({ id: task.id, scope });
        task.lease(runnerId, agent?.id ?? null, now);
        const skill = task.skill === null ? null : await packageOf(task.skill, task.id);
        const prompt = agent ? prompts : null;
        const by = req.runBy(engine ?? task.toolFor(null) ?? '');
        const record = new RunRecord(agent ?? null, skill, prompt, by);
        task.recordRun(runnerId, record, now);
        await tasks.save(task);
        const tooling = { extra: null, localMcp: req.localMcp, relay: hubId !== null };
        const children = await tasks.children(task.id);
        const view = await this.context.jobOf(
          actor,
          task,
          children,
          agent,
          roster,
          skill,
          prompt,
          tooling,
        );
        const before = await new TaskRunRepository(tx).before(task.addedRun);
        jobs.push(view.withRun(task.addedRun?.id ?? null, record.jobView(before)));
      }
      return jobs;
    });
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
      await new RunUsageRepository(tx).save(
        task.id,
        runnerId,
        tool,
        req.runUsage.usage,
        now,
        req.runId,
      );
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

  /**
   * 어느 컴퓨터의 러너인지 아는가. 앱의 기기인데 아직 컴퓨터를 모르면 빌려주지 않는다: 서버 러너로 보고 빌려주면
   * 방금 로그인한 팀원의 앱이 관리자의 일(지시문 · 작업 토큰)을 받는다 (2026-12-24). 앱이 아닌 팀원의 기기도 맡을 일이 없다
   */
  private static placed(actor: Actor, runner: RunnerRow): boolean {
    return runner.hub_id !== null || (actor.ownerId === null && !HubDevices.isApp(actor));
  }

  /**
   * 서버 브라우저 일(browse)을 받는가: 러너가 붙어 있다고 알리고, 그 기기가 서버 러너(권한 server)일 때만.
   * 러너의 말만 믿으면 내 컴퓨터 러너가 browser: true로 서버 브라우저의 쿠키 · 화면 일을 빌려 간다 (2026-12-12 승인 흐름 검토)
   */
  private static serverBrowser(actor: Actor, req: NextJobsInput): boolean {
    return req.browser && actor.onServer();
  }

  /** 러너의 공간과 기기 id, 코드 러너 칸인지 (run 권한 기기만 닿는다) */
  static runnerAt(actor: Actor): readonly [string, string, boolean] {
    if (!actor.spaceId || !actor.id) throw new Forbidden(Actor.RUN);
    return [actor.spaceId, actor.id, actor.inSandbox()];
  }
}
