import { Injectable } from '@nestjs/common';
import {
  type Actor,
  Conflict,
  EntityService,
  Forbidden,
  Idempotency,
  type Sql,
  SystemActor,
  type VersionInput,
} from '../../platform';
import { Project } from './project';
import type { AppChangedInput, CreateProjectInput, UpdateProjectInput } from './project.input';
import { ProjectRepository } from './project.repository';

// 프로젝트 쓰기 (docs/운영.md 13.2). 저장소 프로젝트는 관리자만 만들고 고치고 보관한다.
// 앱 프로젝트는 서버가 앱의 바뀜(app.app.changed)에 맞춘다: 없으면 만들고, 이름 · 주소를 따라가고, 지운 앱이면 보관한다.
@Injectable()
export class ProjectService extends EntityService<Project> {
  private static readonly CREATE = 'create_project';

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
