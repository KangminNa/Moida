import { Injectable } from '@nestjs/common';
import {
  Actor,
  AgentActor,
  BaseService,
  Database,
  Forbidden,
  NotFound,
  NoticeKind,
  type NoticeNew,
  Notices,
  SettingActor,
  type SettingChangeInput,
  SettingOutcome,
  type Sql,
} from '../../platform';
import { AgentRepository } from '../agent/agent.repository';
import { Approval } from '../approval/approval';
import { ApprovalRepository } from '../approval/approval.repository';
import { ProjectQuery } from '../project/project.query';
import { SettingChanges } from '../setting-change/setting-change.policy';
import { TaskRepository } from '../task/task.repository';
import type { HookSetSource } from '../task.tables';
import { TaskNotices } from '../task-notices';
import type { PutHooksInput, ReleaseHooksInput, SaveRepoHooksInput } from './hook.input';
import { HookQuery } from './hook.query';
import { HookBlockRepository, HookSetRepository } from './hook.repository';
import { HookAsk } from './hook-ask.policy';
import { HookBlock } from './hook-block';
import { HookRules, type SourcedRule } from './hook-rules.policy';
import { HookSet } from './hook-set';

// 훅 쓰기 (docs/운영.md D28 · 13.5 P5). 관리자는 Moida 전체 · 프로젝트 훅을 바로 고치고, 에이전트는 propose_setting(hooks)으로
// 제안해 승인 뒤에 바뀐다 (원칙 3 · 7). 저장소 파일의 훅은 러너가 읽어 알린다 (repo_hooks_save, 그 작업의 프로젝트에만):
// 규칙이 빠지거나 풀리면 관리자가 뺄 때까지 그대로 지킨다 (HookHold, 2026-12-25).
// before_tool 판단(gate)은 MCP 입구가 작업 토큰의 도구 호출마다 부른다: 막으면 기록하고 거절, 승인 받기면 승인을 올리고 거절
@Injectable()
export class HookService extends BaseService {
  constructor(
    db: Database,
    private readonly query: HookQuery,
    private readonly projects: ProjectQuery,
  ) {
    super(db);
  }

  /** 관리자가 고친다 (본 version이 지금과 달라야 하면 Conflict) */
  async put(actor: Actor, req: PutHooksInput): Promise<HookSet> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    if (req.projectId !== null) await this.projects.assertLive(actor, req.projectId);
    const source: HookSetSource = req.projectId === null ? 'moida' : 'project';
    return this.transaction((tx) =>
      this.write(tx, spaceId, req.projectId, source, req.hooks, req.version),
    );
  }

  /** 러너가 읽은 저장소 파일의 훅 (그 작업의 프로젝트에만). 선언이 어긋나면 RuleViolation으로 알린다 */
  async saveRepo(actor: Actor, req: SaveRepoHooksInput): Promise<HookSet> {
    actor.assertCan(Actor.AGENT);
    const taskId = actor.runTask();
    if (!taskId) throw new Forbidden(Actor.AGENT);
    if ((await this.projects.idOfTask(actor, taskId)) !== req.projectId)
      throw new Forbidden(Actor.AGENT, '이 작업의 프로젝트가 아니에요');
    const spaceId = actor.requireSpace();
    return this.transaction(async (tx) => {
      const sets = new HookSetRepository(tx);
      const now = new Date();
      const item =
        (await sets.lockOf(spaceId, req.projectId, 'repo')) ??
        HookSet.open(spaceId, req.projectId, 'repo', now);
      const asks = item.replaceFile(req.hooks, now);
      await sets.save(item);
      if (asks) await new Notices(tx).post(HookService.heldNotice(spaceId, req.projectId));
      return item;
    });
  }

  /** 저장소 파일에서 빠진 규칙을 빼도 된다 (관리자만). 본 버전일 때만 */
  async release(actor: Actor, req: ReleaseHooksInput): Promise<HookSet> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    return this.transaction(async (tx) => {
      const sets = new HookSetRepository(tx);
      const item = await sets.lockOf(spaceId, req.projectId, 'repo');
      if (!item) throw new NotFound('저장소의 훅이 없어요');
      item.assertVersion(req.version);
      const now = new Date();
      item.releaseHeld(now);
      await sets.save(item);
      await new Notices(tx).settle(spaceId, HookService.heldKey(req.projectId), now);
      return item;
    });
  }

  private static heldKey(projectId: string): string {
    return `hooks-held:${projectId}`;
  }

  private static heldNotice(spaceId: string, projectId: string): NoticeNew {
    return {
      space_id: spaceId,
      kind: TaskNotices.APPROVAL,
      severity: NoticeKind.IMMEDIATE,
      title: '저장소 훅에서 규칙이 빠졌어요',
      body: '확인하고 뺄 때까지 그대로 지켜요',
      link: `/admin/projects/${projectId}?tab=setup`,
      group_key: HookService.heldKey(projectId),
      data: { projectId },
    };
  }

  /** 설정 바꾸기 제안을 미리 해 본다 (저장하지 않는다) */
  async rehearseSetting(actor: Actor, change: SettingChangeInput): Promise<void> {
    const spaceId = SettingActor.spaceOf(actor);
    const now = await this.query.settingNow(actor, change.targetName);
    const projectId = HookQuery.projectOf(change.targetName);
    HookSet.open(spaceId, projectId, 'project', new Date()).replace(
      HookService.merged(now, change.body),
      new Date(),
    );
  }

  /** 승인한 훅 제안: 승인마다 한 번. 제안한 뒤 바뀌었으면 실패로 끝난다 (다시 제안한다) */
  async applySetting(actor: Actor, change: SettingChangeInput): Promise<void> {
    const spaceId = SettingOutcome.spaceOf(actor, change.key);
    const projectId = HookQuery.projectOf(change.targetName);
    await SettingOutcome.settle(
      (work) => this.transaction(work),
      SettingChanges.TOPIC,
      spaceId,
      change.key,
      async (tx) => {
        const source: HookSetSource = projectId === null ? 'moida' : 'project';
        const sets = new HookSetRepository(tx);
        const now = await sets.lockOf(spaceId, projectId, source);
        const before = HookService.pointsOf(now);
        change.assertUnchanged(before);
        await this.write(
          tx,
          spaceId,
          projectId,
          source,
          HookService.merged(before, change.body),
          null,
        );
      },
    );
  }

  /**
   * before_tool (작업 토큰의 도구 호출마다, MCP 입구): 맞는 규칙이 없으면 그냥 지나간다.
   * block: 기록하고 거절. ask: 이 일에서 승인받은 같은 호출이면 지나가고, 아니면 승인을 올리고(일은 기다린다) 거절
   */
  async gate(actor: Actor, tool: string, args: Readonly<Record<string, unknown>>): Promise<void> {
    const taskId = actor.runTask();
    if (!taskId || !(actor instanceof AgentActor) || HookRules.EXEMPT.includes(tool)) return;
    const found = await this.query.gateOf(actor, () => this.projects.idOfTask(actor, taskId));
    const hit = HookRules.match(found.rules, tool, args);
    if (!hit) return;
    const digest = HookRules.digest(tool, args);
    if (hit.rule.action === 'ask' && found.allowed.includes(digest)) return;
    await this.record(actor, taskId, found.projectId, tool, digest, hit);
    const why = hit.rule.reason ? `: ${hit.rule.reason}` : '';
    if (hit.rule.action === 'block')
      throw new Forbidden(
        'hook',
        `훅(${hit.source})이 막은 도구예요${why}. 다른 방법으로 해 주세요`,
      );
    throw new Forbidden(
      'hook',
      `훅(${hit.source})이 승인을 받게 한 도구예요${why}. 승인을 올렸으니 이 실행은 여기서 끝내요 (승인되면 같은 입력으로 다시 불러요)`,
    );
  }

  private record(
    actor: AgentActor,
    taskId: string,
    projectId: string | null,
    tool: string,
    digest: string,
    hit: SourcedRule,
  ): Promise<void> {
    const spaceId = actor.requireSpace();
    const now = new Date();
    return this.transaction(async (tx) => {
      await new HookBlockRepository(tx).save(
        HookBlock.open(spaceId, projectId, taskId, tool, hit, now),
      );
      if (hit.rule.action !== 'ask') return;
      const tasks = new TaskRepository(tx);
      const task = await tasks.lock(spaceId, taskId);
      const agent = await new AgentRepository(tx).load(spaceId, actor.agentId);
      const ask = HookAsk.request(task, tool, digest, hit);
      // 대화의 결과 카드로 미루지 않고 바로 승인을 묻는다 (확인 필요 판단과 같게, 회차 아래 approvalIds로 보인다)
      const approval = Approval.request(task, agent, ask.fields, now, null, ask.payload);
      await tasks.save(task);
      await new ApprovalRepository(tx).save(approval);
    });
  }

  private async write(
    tx: Sql,
    spaceId: string,
    projectId: string | null,
    source: HookSetSource,
    hooks: unknown,
    version: number | null,
  ): Promise<HookSet> {
    const sets = new HookSetRepository(tx);
    const now = new Date();
    const found = await sets.lockOf(spaceId, projectId, source);
    if (found && version !== null) found.assertVersion(version);
    const item = found ?? HookSet.open(spaceId, projectId, source, now);
    item.replace(hooks, now);
    await sets.save(item);
    return item;
  }

  /** 제안의 칸(지점)만 지금 값 위에 얹는다: 보내지 않은 지점은 그대로 */
  private static merged(
    now: Readonly<Record<string, unknown>>,
    body: Readonly<Record<string, unknown>>,
  ): Record<string, unknown> {
    const merged: Record<string, unknown> = {};
    for (const point of HookRules.POINTS)
      merged[point] = body[point] !== undefined ? body[point] : now[point];
    return merged;
  }

  /** 설정 한 줄과 같은 모양의 지금 값 (assertUnchanged가 줄마다 견준다) */
  private static pointsOf(item: HookSet | null): Record<string, unknown> {
    const h = item?.hooks ?? {};
    return {
      on_start: { note: h.on_start?.note ?? '', run: [...(h.on_start?.run ?? [])] },
      before_tool: [...(h.before_tool ?? [])],
      after_change: [...(h.after_change ?? [])],
      before_finish: [...(h.before_finish ?? [])],
    };
  }
}
