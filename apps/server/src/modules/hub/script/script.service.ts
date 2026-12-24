import { Injectable } from '@nestjs/common';
import {
  Actor,
  ChatTargets,
  Database,
  EntityService,
  Forbidden,
  RuleViolation,
  type Sql,
} from '../../platform';
import type { CommandRunInput } from '../command/command.input';
import { CommandQuery } from '../command/command.query';
import { CommandTemplate } from '../command/command-template.policy';
import { Hub } from '../computer/hub';
import { HubQuery } from '../computer/hub.query';
import { HubNotices } from '../hub-notices';
import { HubL2Board } from '../l2/hub-l2-board';
import { HubLinks } from '../link/hub-links';
import { ReplyWatchQuery } from '../watch/reply-watch.query';
import { Script } from './script';
import type {
  HubRunInput,
  ScriptEventInput,
  ScriptIdInput,
  ScriptLocalInput,
  ScriptReplyInput,
} from './script.input';
import { ScriptQuery } from './script.query';
import { ScriptRepository } from './script.repository';
import type { ScriptView } from './script.view';
import { ScriptGate } from './script-gate.policy';
import { ScriptPlanInput } from './script-plan.input';

// 스크립트 쓰기 (H1 2026-12-17, docs/허브.md 3 · 5장).
// 맡기기 · 답 · 멈춤은 Moda(작업 토큰), 멈춤은 관리자도. 사건은 그 스크립트를 받은 허브 앱만.
// 허브에 보내기와 기다리기는 트랜잭션 밖에서 한다 (HubLinks). 끊겨 있으면 다시 붙을 때 끝나지 않은 것을 다시 보낸다
@Injectable()
export class ScriptService extends EntityService<Script> {
  constructor(
    db: Database,
    private readonly hubs: HubQuery,
    private readonly scripts: ScriptQuery,
    private readonly links: HubLinks,
    private readonly l2: HubL2Board,
    private readonly targets: ChatTargets,
    private readonly commands: CommandQuery,
    private readonly watches: ReplyWatchQuery,
  ) {
    super(db);
  }

  protected store(tx: Sql): ScriptRepository {
    return new ScriptRepository(tx);
  }

  /**
   * 허브에 맡긴다. 같은 허브 · 같은 request_id면 처음 만든 스크립트 (표의 unique). 서버가 먼저 거르고(ScriptGate: permission · offline ·
   * paused · l2_unavailable, 422의 reason) 보낸 뒤, 물음 · 끝 · wait_seconds까지 기다려 지금 모습을 돌려준다
   */
  async run(actor: Actor, req: HubRunInput): Promise<ScriptView> {
    actor.assertCan(Actor.AGENT);
    return this.start(actor, req.hubId, req.requestId, req.plan, req.dryRun, req.waitSeconds, null);
  }

  /**
   * 명령 책의 명령을 부른다 (T8): 지금 판의 틀에 값을 넣어 펼친 스크립트를 hub_run과 같은 길로 맡긴다.
   * 권한 · 범위 · 확인은 그대로 본다 (명령은 지름길이 아니다). 끈 명령은 422 disabled
   */
  async runCommand(actor: Actor, req: CommandRunInput): Promise<ScriptView> {
    actor.assertCan(Actor.AGENT);
    const command = await this.commands.runnable(actor, req.name);
    const filled = CommandTemplate.fill(command.template, command.params, req.args);
    const plan = ScriptPlanInput.of({
      ...filled,
      goal: req.goal ?? CommandTemplate.goalOf(command.name, req.args),
    });
    return this.start(actor, req.hubId, req.requestId, plan, req.dryRun, req.waitSeconds, command);
  }

  private async start(
    actor: Actor,
    hubIdReq: string | null,
    requestId: string,
    plan: ScriptPlanInput,
    dryRun: boolean,
    waitSeconds: number,
    command: { readonly name: string; readonly revision: number } | null,
  ): Promise<ScriptView> {
    const spaceId = actor.requireSpace();
    const chat = await this.targets.of(actor);
    const hubId = ScriptGate.pick(hubIdReq, chat);
    const gate = await this.hubs.runGate(actor, hubId);
    ScriptGate.assertAimed(gate, chat);
    const guest = gate.shares === null ? null : { personId: actor.ownerId };
    const script = await this.transaction(async (tx) => {
      const scripts = this.store(tx);
      const before = await scripts.findRequest(hubId, requestId);
      if (before) return before;
      const open = dryRun ? 0 : await scripts.busyOf(hubId);
      const mine = guest && !dryRun ? await scripts.guestOf(hubId, guest.personId) : 0;
      ScriptGate.checkGuest(gate, plan, this.links.shares(hubId), mine);
      ScriptGate.check(
        gate,
        this.links.online(hubId),
        plan,
        dryRun,
        open,
        // 서버의 빠른 모델은 관리자의 구독이라 팀원의 컴퓨터에는 없다 (O5a)
        gate.hub.owner_id === null && this.l2.serving(Date.now()),
      );
      const opened = Script.open(
        spaceId,
        hubId,
        actor.runTask(),
        requestId,
        plan.goal,
        plan.toJSON(),
        dryRun,
        new Date(),
        command,
        guest,
      );
      await scripts.save(opened);
      return opened;
    });
    if (script.isOpen) this.links.send(hubId, 'script', script.message());
    return this.scripts.one(actor, script.id, waitSeconds * 1000);
  }

  /** Moda가 물음에 답한다: 물은 자리부터 이어 할 단계를 보낸다 */
  async reply(actor: Actor, req: ScriptReplyInput): Promise<ScriptView> {
    actor.assertCan(Actor.AGENT);
    await this.scripts.assertMine(actor, req.scriptId);
    const script = await this.edit(actor, req.scriptId, (s) => {
      if (s.isGuest) ScriptGate.assertGuestSteps(req.steps.verbs, req.steps.needsL2);
      s.reply(req.steps.written.length, new Date());
    });
    this.links.send(script.hubId, 'reply', { id: script.id, steps: req.steps.written });
    return this.scripts.one(actor, script.id, req.waitSeconds * 1000);
  }

  /** 멈춘다 (Moda나 그 컴퓨터의 주인). 허브에도 알린다. 이미 끝났으면 그대로 */
  async stop(actor: Actor, req: ScriptIdInput): Promise<ScriptView> {
    await this.scripts.assertMine(actor, req.scriptId);
    const by = actor.kind === 'owner' ? '관리자' : actor.kind === 'member' ? '팀원' : 'Moda';
    const script = await this.transaction(async (tx) => {
      const scripts = this.store(tx);
      const stopped = await scripts.lock(actor.requireSpace(), req.scriptId);
      if (stopped.stop(by, new Date())) await HubNotices.settle(tx, stopped);
      await scripts.save(stopped);
      return stopped;
    });
    this.links.send(script.hubId, 'stop', { id: script.id });
    this.links.settle(script.id);
    return this.scripts.one(actor, script.id);
  }

  /** 허브가 알린 사건 하나. 물음 · 끝이면 기다리는 쪽을 깨우고, 끝 결과는 서버 메모리에 10분 */
  async event(actor: Actor, hubId: string, req: ScriptEventInput): Promise<void> {
    Hub.deviceOf(actor);
    const hub = req.kind.startsWith('confirm.') ? (await this.hubs.gateOf(actor, hubId)).hub : null;
    const noted = await this.transaction(async (tx) => {
      const scripts = this.store(tx);
      const script = await scripts.lock(actor.requireSpace(), req.scriptId);
      if (!script.belongsTo(hubId)) throw new Forbidden(Actor.HUB, '이 허브의 스크립트가 아니에요');
      const changed = script.note(req.kind, req.data, new Date());
      await scripts.save(script);
      if (changed && hub && req.kind === 'confirm.wait')
        await HubNotices.confirming(tx, hub, script.id, req.data);
      if (changed && (req.kind === 'confirm.done' || !script.isOpen))
        await HubNotices.settle(tx, script);
      return changed;
    });
    if (!noted) return;
    if (req.kind === 'script.end' && req.result !== null)
      this.links.keep(req.scriptId, req.result, Date.now());
    if (req.kind === 'escalate' || req.kind === 'script.end') this.links.settle(req.scriptId);
  }

  /**
   * 앱의 로컬 MCP로 앱이 먼저 돌린 스크립트의 기록 (M3 2026-12-20, docs/허브.md 5j). 그 허브 앱만, 그 앱 러너가 쥔 열린 일만
   * (runs_on = 이 허브). 같은 id는 한 번만 받는다. 허브에 보내지 않는다 (앱이 이미 돌린다). 거절하면 앱이 그 스크립트를 멈춘다
   */
  async local(actor: Actor, hubId: string, req: ScriptLocalInput): Promise<void> {
    Hub.deviceOf(actor);
    const spaceId = actor.requireSpace();
    const host = await this.targets.hostOf(spaceId, req.taskId);
    // 사람이 늦게 누른 답(V5b)은 그 회차가 끝난 뒤에 나간다: 살아 있는 지켜보기의 일이면 받는다
    const open =
      host?.open ||
      (req.watchId !== null && (await this.watches.answers(hubId, req.watchId, req.taskId)));
    if (!open || host?.runsOn !== hubId)
      throw new RuleViolation('이 앱의 러너가 쥔 일이 아니에요').because('not_my_task');
    await this.transaction(async (tx) => {
      const scripts = this.store(tx);
      if (await scripts.findRequest(hubId, Script.localRequest(req.scriptId))) return;
      const plan = req.plan;
      await scripts.save(
        Script.local(
          spaceId,
          hubId,
          req.scriptId,
          req.taskId,
          plan.goal,
          plan.toJSON(),
          req.dryRun,
          new Date(),
        ),
      );
    });
  }

  /** 허브가 다시 붙었을 때: 끝나지 않은 스크립트를 다시 보낸다 (허브는 id마다 한 번만 돈다) */
  async resend(actor: Actor, hubId: string): Promise<number> {
    Hub.deviceOf(actor);
    const open = await this.transaction((tx) => this.store(tx).openOf(hubId));
    for (const script of open) this.links.send(hubId, 'script', script.message());
    return open.length;
  }

  private edit(actor: Actor, scriptId: string, act: (s: Script) => void): Promise<Script> {
    return this.transaction(async (tx) => {
      const scripts = this.store(tx);
      const script = await scripts.lock(actor.requireSpace(), scriptId);
      act(script);
      await scripts.save(script);
      return script;
    });
  }
}
