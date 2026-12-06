import { Conflict, Database, TableRepository } from '../../platform';
import { projects } from '../task.schema';
import type { ProjectRow } from '../task.tables';
import { Project } from './project';

// task.projects ↔ Project. 불러오기 · 잠그기 · 저장(바뀐 칸만, version으로 늦은 쓰기를 막는다)은 기반이 한다.
export class ProjectRepository extends TableRepository<ProjectRow, Project> {
  private static readonly SLUG_LIVE = 'projects_slug_live';

  protected readonly table = projects;
  protected readonly noun = '프로젝트';

  protected toEntity(row: ProjectRow): Project {
    return Project.restore(row);
  }

  /** 보관하지 않은 프로젝트의 주소는 공간에 하나 */
  override async save(project: Project): Promise<void> {
    try {
      await super.save(project);
    } catch (error) {
      if (Database.isUniqueViolation(error, ProjectRepository.SLUG_LIVE))
        throw new Conflict('이미 쓰는 주소예요');
      throw error;
    }
  }

  /** 그 주소를 쓰는 보관하지 않은 프로젝트가 있는가 (except는 빼고) */
  async slugTaken(spaceId: string, slug: string, except: string | null): Promise<boolean> {
    const [row] = await this.sql<{ id: string }[]>`
      SELECT id FROM task.projects
      WHERE space_id = ${spaceId} AND slug = ${slug} AND archived_at IS NULL
        AND id IS DISTINCT FROM ${except}::uuid
      LIMIT 1`;
    return row !== undefined;
  }

  /**
   * 뉴스레터 프로젝트를 만들 자리: 공간을 잠그고(트랜잭션 동안) 살아 있는 뉴스레터가 없으면 쓸 주소를 준다.
   * 주소는 newsletter, 쓰는 중이면 newsletter-2 … (있으면 null)
   */
  async lockNewsletterSlot(spaceId: string): Promise<string | null> {
    await this.sql`SELECT pg_advisory_xact_lock(hashtext(${`task.newsletter:${spaceId}`}))`;
    const [have] = await this.sql<{ id: string }[]>`
      SELECT id FROM task.projects
      WHERE space_id = ${spaceId} AND kind = 'newsletter' AND archived_at IS NULL`;
    if (have) return null;
    for (let n = 1; n < 100; n += 1) {
      const slug = n === 1 ? 'newsletter' : `newsletter-${n}`;
      if (!(await this.slugTaken(spaceId, slug, null))) return slug;
    }
    return null;
  }
}
