import { BaseEntity, Conflict, type Sql } from '../../platform';
import { Project } from './project';
import { ProjectRepository } from './project.repository';

/**
 * 대화를 시작하면 그 대화의 프로젝트가 시작된다 (2026-12-07, 사용자 "대화 시작하면 그게 프로젝트 시작으로 하자. 찾지 않도록 해").
 * 콘솔의 새 대화가 프로젝트를 고르지 않았고 작업장의 작업에서 연 대화도 아니면, 같은 트랜잭션에서 일반 프로젝트(plain) 하나를 열어 묶는다.
 * Moda는 있는 프로젝트를 찾지 않는다. 이름은 첫 메시지의 첫 줄, 주소는 서버가 정한다 (영문이 없으면 p-<무작위 8자>:
 * id 앞부분은 시각이라 대화마다 프로젝트가 생기면 몇 시간 안에 겹친다).
 * AgentEdit · ChatTalk처럼 부르는 쪽(ChatService.create)의 트랜잭션에서 돈다
 */
export class ProjectStart {
  private static readonly SLUG_TRIES = 50;

  constructor(private readonly tx: Sql) {}

  /** 첫 메시지로 프로젝트 하나를 열어 저장하고 id를 돌려준다 */
  async open(spaceId: string, message: string, now: Date): Promise<string> {
    const items = new ProjectRepository(this.tx);
    const name = ProjectStart.nameOf(message);
    const item = Project.open(spaceId, { name, slug: ProjectStart.slugOf(name) }, now, 'plain');
    const base = item.view().toJSON().slug;
    for (let n = 2; await items.slugTaken(spaceId, item.view().toJSON().slug, null); n++) {
      if (n > ProjectStart.SLUG_TRIES) throw new Conflict('프로젝트 주소를 정하지 못했어요');
      item.withSuffix(base, n);
    }
    await items.save(item);
    return item.id;
  }

  /** 이름의 영문 주소, 없으면 p-<무작위 8자> */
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
