import { Injectable } from '@nestjs/common';
import {
  Actor,
  AgentActor,
  Conflict,
  Database,
  EntityService,
  Forbidden,
  Idempotency,
  RuleViolation,
  SettingActor,
  type SettingChangeInput,
  SettingOutcome,
  type Sql,
  SystemActor,
  type VersionInput,
} from '../../platform';
import { AgentRepository } from '../agent/agent.repository';
import { Approval } from '../approval/approval';
import { ApprovalRepository } from '../approval/approval.repository';
import { SettingChanges } from '../setting-change/setting-change.policy';
import { Project } from './project';
import type {
  AppChangedInput,
  CreateProjectInput,
  RequestProjectMapInput,
  SaveProjectMapInput,
  UpdateProjectInput,
} from './project.input';
import { ProjectQuery } from './project.query';
import { ProjectRepository } from './project.repository';
import { ProjectMapSavedView } from './project.view';
import { ProjectMapEdit } from './project-map-edit';

// 프로젝트 쓰기 (docs/운영.md 13.2). 저장소 프로젝트는 관리자만 만들고 고치고 보관한다.
// 앱 프로젝트는 서버가 앱의 바뀜(app.app.changed)에 맞춘다: 없으면 만들고, 이름 · 주소를 따라가고, 지운 앱이면 보관한다.
@Injectable()
export class ProjectService extends EntityService<Project> {
  private static readonly CREATE = 'create_project';
  private static readonly MAP = 'project_map';
  private static readonly HELD = 'project_map_held';
  /** 지도를 만드는 역할 (task/agent-roles.json) */
  private static readonly ARCHITECT = 'architect';

  constructor(
    db: Database,
    private readonly query: ProjectQuery,
  ) {
    super(db);
  }

  protected store(tx: Sql): ProjectRepository {
    return new ProjectRepository(tx);
  }

  /** 저장소 프로젝트 만들기. 같은 requestId가 다시 오면 처음 만든 것을 돌려준다. 쓰는 주소면 409 */
  async create(actor: Actor, req: CreateProjectInput): Promise<Project> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    return this.transaction(async (tx) => {
      const items = this.store(tx);
      const once = new Idempotency(tx, actor.id ?? spaceId, req.requestId, ProjectService.CREATE);
      const before = await once.previous();
      if (before) return items.load(spaceId, String(before.id));
      const item = Project.open(spaceId, req.fields, new Date());
      if (await items.slugTaken(spaceId, item.view().toJSON().slug, null))
        throw new Conflict('이미 쓰는 주소예요');
      await items.save(item);
      await once.remember({ id: item.id });
      return item;
    });
  }

  /** 본 version이 지금과 다르면 409 */
  update(actor: Actor, req: UpdateProjectInput): Promise<Project> {
    return this.changeAsOwner(actor, req, (item) => item.edit(req.changes, new Date()));
  }

  /** 보관 (지우지 않는다). 저장소 프로젝트만 */
  archive(actor: Actor, req: VersionInput): Promise<Project> {
    return this.changeAsOwner(actor, req, (item) => item.archive(new Date()));
  }

  /**
   * 지도 만들기를 맡긴다 (관리자). 설계 에이전트의 코드 작업을 코드 플러그인이 연다 (task.project.map_requested):
   * 저장소를 읽고 AGENTS.md를 PR로 올리고 project_map_save로 지도를 남긴다. 같은 requestId는 한 번
   */
  async requestMap(actor: Actor, req: RequestProjectMapInput): Promise<Project> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    return this.transaction(async (tx) => {
      const items = this.store(tx);
      const item = await items.lock(spaceId, req.id);
      const once = new Idempotency(tx, actor.id ?? spaceId, req.requestId, ProjectService.MAP);
      if (await once.previous()) return item;
      const agents = await new AgentRepository(tx).presets(spaceId);
      const architect = agents.find((a) => a.preset === ProjectService.ARCHITECT);
      if (!architect) throw new RuleViolation('설계 에이전트가 없어요');
      item.requestMap(req.requestId, architect.id);
      await items.save(item);
      await once.remember({ id: item.id });
      return item;
    });
  }

  /**
   * 에이전트의 지도 저장 (MCP project_map_save, 작업 토큰): 그 작업의 프로젝트에만.
   * 관리자가 손으로 고친 지도 · 스택 · 명령과 다르면 덮지 않고 설정 바꾸기 제안(승인 대기)으로 올린다 (원칙 3, 작업마다 하나).
   * detected(러너가 선언에서 읽은 값)는 빈 칸만 채워서 덮는 것이 없다
   */
  async saveMap(actor: Actor, req: SaveProjectMapInput): Promise<ProjectMapSavedView> {
    if (!(actor instanceof AgentActor) || !actor.spaceId) throw new Forbidden(Actor.AGENT);
    const { spaceId, agentId, taskId } = actor;
    if ((await this.query.idOfTask(actor, taskId)) !== req.projectId)
      throw new Forbidden(Actor.AGENT, '이 작업의 프로젝트가 아니에요');
    const now = new Date();
    return this.transaction(async (tx) => {
      const items = this.store(tx);
      const item = await items.lock(spaceId, req.projectId);
      const hosts = { hosts: req.hosts, hosts_blocked: req.hostsBlocked };
      if (req.detected || !item.heldFor(req.changes)) {
        if (!req.detected) item.saveMap(req.changes, now);
        item.noteDetected(req.detected ? { ...req.changes, ...hosts } : hosts, now);
        await items.save(item);
        return new ProjectMapSavedView(item.id, item.version, null);
      }
      const once = new Idempotency(tx, taskId, req.projectId, ProjectService.HELD);
      const before = await once.previous();
      if (before) return new ProjectMapSavedView(item.id, item.version, String(before.approvalId));
      const row = await this.query.rowOf(tx, spaceId, item.id);
      const change = ProjectMapEdit.held(item, row, req.projectId, req.changes);
      const approval = Approval.open(
        {
          space_id: spaceId,
          task_id: null,
          agent_id: agentId,
          action: Approval.SETTING_CHANGE,
          target_kind: ProjectMapEdit.SETTING.setting,
          target_id: item.id,
          target_version: item.version,
          note: '직접 고친 프로젝트 지도와 달라서 덮지 않고 올려요',
          payload: change.payload(),
        },
        now,
      );
      await new ApprovalRepository(tx).save(approval);
      await once.remember({ approvalId: approval.id });
      return new ProjectMapSavedView(item.id, item.version, approval.id);
    });
  }

  /** 설정 바꾸기 제안의 미리 해 보기: 같은 줄을 지나고 저장하지 않는다 */
  async rehearseSetting(actor: Actor, change: SettingChangeInput): Promise<void> {
    const spaceId = SettingActor.spaceOf(actor);
    await this.transaction(async (tx) => {
      const item = await this.store(tx).lock(spaceId, String(change.targetId));
      item.assertVersion(change.version);
      item.saveMap(ProjectMapEdit.changesOf(change.body), new Date());
    });
  }

  /** 승인한 지도 제안: 승인마다 한 번. 그사이 프로젝트가 바뀌었으면 실패로 끝난다 (다시 제안한다) */
  async applySetting(actor: Actor, change: SettingChangeInput): Promise<void> {
    const spaceId = SettingOutcome.spaceOf(actor, change.key);
    await SettingOutcome.settle(
      (work) => this.transaction(work),
      SettingChanges.TOPIC,
      spaceId,
      change.key,
      async (tx) => {
        const items = this.store(tx);
        const item = await items.lock(spaceId, String(change.targetId));
        item.assertVersion(change.version);
        item.saveMap(ProjectMapEdit.changesOf(change.body), new Date());
        await items.save(item);
      },
    );
  }

  /**
   * 앱의 바뀜에 앱 프로젝트를 맞춘다 (서버만). 두 번 받아도 같다: 앱마다 프로젝트는 하나(app_id 유일)이고,
   * 지운 앱이면 보관, 아니면 없을 때 만들고 있으면 이름 · 주소를 따라간다. 이름 · 주소가 없는 옛 이벤트는 만들지 않는다
   */
  async syncApp(actor: Actor, spaceId: string, app: AppChangedInput): Promise<void> {
    if (!(actor instanceof SystemActor)) throw new Forbidden('system');
    const now = new Date();
    await this.transaction(async (tx) => {
      const items = this.store(tx);
      const project = await items.lockByApp(app.appId);
      if (app.deleted) {
        if (!project) return;
        project.archiveWithApp(now);
        await items.save(project);
        return;
      }
      if (app.name === null || app.slug === null) return;
      const slug = await this.freeSlug(items, spaceId, app, project?.id ?? null);
      if (project) {
        project.followApp(app.name, slug, now);
        await items.save(project);
        return;
      }
      await items.save(Project.openForApp(spaceId, app.appId, app.name, slug, now));
    });
  }

  /** 앱의 주소가 저장소 프로젝트와 겹치면 뒤에 -app, 그것도 쓰면 앱 id의 끝자리를 붙인다 */
  private async freeSlug(
    items: ProjectRepository,
    spaceId: string,
    app: AppChangedInput,
    except: string | null,
  ): Promise<string> {
    const slug = app.slug ?? '';
    const tail = app.appId.replace(/-/g, '').slice(-8);
    const candidates = [
      slug,
      `${slug.slice(0, Project.SLUG_MAX - 4).replace(/-+$/, '')}-app`,
      `app-${tail}`,
    ];
    for (const candidate of candidates)
      if (!(await items.slugTaken(spaceId, candidate, except))) return candidate;
    return `app-${tail}`;
  }
}
