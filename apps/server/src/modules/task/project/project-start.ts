import { BaseEntity, Conflict, RuleViolation, type Sql } from '../../platform';
import { Project } from './project';
import { ProjectRepository } from './project.repository';

/**
 * 대화를 프로젝트로 연다 (2026-12-09, 2026-12-07의 "대화 시작 = 프로젝트 시작"을 바꿈): 대화는 프로젝트 없이 시작하고,
 * 관리자가 "프로젝트로 열기"를 누르면(Moda가 project_offer로 물을 수 있다) 일반 프로젝트(plain) 하나를 열어 그 대화에 묶는다.
 * 이름은 대화 이름의 첫 줄, 주소는 서버가 정한다 (영문이 없으면 p-<무작위 8자>: id 앞부분은 시각이라 겹칠 수 있다).
 * 부르는 쪽(ProjectOfferService.open)의 트랜잭션에서 돈다
 */
export class ProjectStart {
  private static readonly SLUG_TRIES = 50;

  constructor(private readonly tx: Sql) {}

  /** 첫 메시지로 프로젝트 하나를 열어 저장하고 id를 돌려준다 */
  async open(spaceId: string, message: string, now: Date): Promise<string> {
    return this.save(spaceId, ProjectStart.nameOf(message), null, now);
  }

  /** 가져온 저장소의 프로젝트 (2026-12-30, docs/허브.md 5d-7장). 보관하지 않은 것이 이미 있으면 그것 */
  async forRepo(spaceId: string, name: string, repoId: string, now: Date) {
    const before = await new ProjectRepository(this.tx).ofRepo(spaceId, repoId);
    const projectId = before ?? (await this.save(spaceId, ProjectStart.nameOf(name), repoId, now));
    return { projectId, created: before === null };
  }

  private async save(spaceId: string, name: string, repoId: string | null, now: Date) {
    const items = new ProjectRepository(this.tx);
    const fields = { name, slug: ProjectStart.slugOf(name), repo_id: repoId };
    const item = Project.open(spaceId, fields, now);
    const base = item.view().toJSON().slug;
    for (let n = 2; await items.slugTaken(spaceId, item.view().toJSON().slug, null); n++) {
      if (n > ProjectStart.SLUG_TRIES) throw new Conflict('프로젝트 주소를 정하지 못했어요');
      item.withSuffix(base, n);
    }
    await items.save(item);
    return item.id;
  }

  /**
   * 이미 있는 프로젝트를 고를 때 (찾기를 프로젝트로 정리, 2026-12-12): 같은 공간의 보관하지 않은 프로젝트. 이름을 돌려준다
   */
  async existing(spaceId: string, projectId: string): Promise<string> {
    const project = await new ProjectRepository(this.tx).lock(spaceId, projectId);
    if (project.archived) throw new RuleViolation('보관한 프로젝트예요');
    return project.view().toJSON().name;
  }

  /**
   * 대화 이름을 바꾸면 그 대화의 프로젝트 이름도 바꾼다 (2026-12-07, 대화 하나 = 프로젝트 하나).
   * 일반 프로젝트(plain)만: 저장소 프로젝트는 여러 대화가 함께 쓴다. 보관한 프로젝트 · 주소는 그대로
   */
  async rename(spaceId: string, projectId: string, title: string, now: Date): Promise<void> {
    const items = new ProjectRepository(this.tx);
    const item = await items.lock(spaceId, projectId);
    if (!item.plain || item.archived) return;
    item.edit({ name: ProjectStart.nameOf(title) }, now);
    await items.save(item);
  }

  /** 이름의 영문 주소, 없으면 p-<무작위 8자> */
  static slugOf(name: string): string {
    const random = BaseEntity.newId().replace(/-/g, '').slice(-8);
    const slug = Project.slugOf(name, random);
    return slug.startsWith('p-') && slug.length === 8 ? `p-${random}` : slug;
  }

  /** 첫 메시지의 첫 줄을 이름 한도로 자른다. 비었으면 "새 프로젝트" */
  static nameOf(message: string): string {
    const line =
      message
        .split('\n')
        .find((l) => l.trim().length > 0)
        ?.trim() ?? '';
    const name = line.length > Project.NAME_MAX ? `${line.slice(0, Project.NAME_MAX - 1)}…` : line;
    return name || '새 프로젝트';
  }
}
