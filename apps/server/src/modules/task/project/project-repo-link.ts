import {
  type Actor,
  NoticeKind,
  Notices,
  type ProjectHere,
  type ProjectLinked,
  type ProjectOpened,
  type Sql,
} from '../../platform';
import { TaskNotices } from '../task-notices';
import { ProjectQuery } from './project.query';
import { ProjectRepository } from './project.repository';
import { ProjectStart } from './project-start';

/**
 * 프로젝트에 저장소 잇기 (플러그인 API 0.35, 2026-12-07 GitHub 연결을 대화로, docs/코드작업.md 9h):
 * code-github가 Moda의 대화에서 찾거나 만든 저장소를 그 대화의 프로젝트에 잇는다 (platform ProjectRepos에 등록).
 * here는 작업 토큰의 일이 가리키는 프로젝트(next_jobs의 here와 같은 줄), link는 패키지의 트랜잭션에서
 * 프로젝트를 잠그고 Project.linkRepo로 잇는다. 이으면 관리자에게 기록 알림 한 줄 (승인 없음, 원칙 7 예외)
 */
export class ProjectRepoLink {
  constructor(private readonly query: ProjectQuery) {}

  async here(actor: Actor): Promise<ProjectHere | null> {
    const taskId = actor.runTask();
    if (!taskId) return null;
    const row = await this.query.hereOf(actor, taskId);
    return row ? { projectId: row.id, repoId: row.repo_id ?? null } : null;
  }

  open(tx: Sql, spaceId: string, name: string, repoId: string): Promise<ProjectOpened> {
    return new ProjectStart(tx).forRepo(spaceId, name, repoId, new Date());
  }

  async link(
    tx: Sql,
    spaceId: string,
    projectId: string,
    repoId: string,
    replace: boolean,
  ): Promise<ProjectLinked> {
    const projects = new ProjectRepository(tx);
    const project = await projects.lock(spaceId, projectId);
    const now = new Date();
    const linked = project.linkRepo(repoId, replace, now);
    if (linked !== 'linked') return linked;
    await projects.save(project);
    await new Notices(tx).post({
      space_id: spaceId,
      kind: TaskNotices.REPO_LINKED,
      severity: NoticeKind.LOG,
      title: `${project.view().toJSON().name}: 저장소를 이었어요`,
      body: replace ? '승인한 저장소로 바꿨어요' : 'Moda가 대화에서 이었어요',
      link: `/admin?project=${projectId}`,
      group_key: `repo-linked:${projectId}`,
      data: { projectId, repoId },
    });
    return linked;
  }
}
