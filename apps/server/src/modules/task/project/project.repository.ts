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

  /** 그 저장소를 이은 보관하지 않은 프로젝트. 여럿이면 먼저 만든 것 */
  async ofRepo(spaceId: string, repoId: string): Promise<string | null> {
    const [row] = await this.sql<{ id: string }[]>`
      SELECT id FROM task.projects
      WHERE space_id = ${spaceId} AND repo_id = ${repoId} AND archived_at IS NULL
      ORDER BY id LIMIT 1`;
    return row?.id ?? null;
  }
}
