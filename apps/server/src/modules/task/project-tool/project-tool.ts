import { BaseEntity, NotFound, RuleViolation, TableEntity } from '../../platform';
import type { ProjectToolNew, ProjectToolRevisionNew, ProjectToolRow } from '../task.tables';
import { ProjectToolView, ToolKeptView } from './project-tool.view';
import { ToolFiles } from './tool-files.policy';

/** 도구의 내용 (판 하나): 설명 · 실행 명령 · 파일 */
export interface ToolBody {
  description: string;
  run: string;
  files: Record<string, string>;
}

// 프로젝트 도구 하나 (task.project_tools, 2026-12-10 맡기면 끝까지 B): 막힌 일을 풀려고 에이전트가 칸 안에서 만든 스크립트.
// 프로젝트마다 이름이 하나, 고치면 판(revision)을 올리고 판 표에 한 줄을 더한다 (추가만, 원칙 2). 지우기는 관리자 (deleted_at)
export class ProjectTool extends TableEntity<ProjectToolRow, ProjectToolNew> {
  static readonly NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
  static readonly TEXT_MAX = 300;
  /** 프로젝트마다 살아 있는 도구 수 */
  static readonly PER_PROJECT = 30;

  /** 새 도구 (판 1). live는 그 프로젝트의 살아 있는 도구 수 */
  static open(
    place: { spaceId: string; projectId: string; taskId: string },
    name: string,
    body: ToolBody,
    live: number,
    now: Date,
  ): ProjectTool {
    if (!ProjectTool.NAME.test(name))
      throw new RuleViolation(
        '도구 이름은 영문 소문자 · 숫자 · 하이픈 40자예요 (예: scrape-prices)',
      );
    if (live >= ProjectTool.PER_PROJECT)
      throw new RuleViolation(
        `프로젝트의 도구는 ${ProjectTool.PER_PROJECT}개까지예요. 있는 도구를 고쳐 써요`,
      );
    const checked = ProjectTool.checked(body);
    return new ProjectTool(
      {
        id: BaseEntity.newId(),
        space_id: place.spaceId,
        project_id: place.projectId,
        name,
        ...checked,
        revision: 1,
        made_by_task: place.taskId,
        version: 1,
        deleted_at: null,
        created_at: now,
        updated_at: now,
      },
      true,
    );
  }

  static restore(row: ProjectToolRow): ProjectTool {
    return new ProjectTool(row);
  }

  /** 고친다: 내용이 같으면 아무것도 적지 않고 false (같은 도구를 다시 남겨도 판이 늘지 않는다) */
  revise(body: ToolBody, taskId: string, now: Date): boolean {
    const checked = ProjectTool.checked(body);
    const same =
      checked.description === this.row.description &&
      checked.run === this.row.run &&
      ToolFiles.same(this.row.files, checked.files);
    if (same) return false;
    this.put('description', checked.description);
    this.put('run', checked.run);
    this.put('files', checked.files);
    this.put('revision', this.row.revision + 1);
    this.put('made_by_task', taskId);
    this.put('updated_at', now);
    return true;
  }

  /** 관리자가 지운다 (판은 남는다). 다른 프로젝트의 도구면 없는 것과 같다 */
  remove(projectId: string, now: Date): void {
    if (this.row.project_id !== projectId) throw new NotFound('도구를 찾을 수 없어요');
    if (this.row.deleted_at !== null) throw new RuleViolation('이미 지운 도구예요');
    this.put('deleted_at', now);
    this.put('updated_at', now);
  }

  /** 지금 판을 판 표의 줄로 (추가만: 트리거가 UPDATE · DELETE를 막는다) */
  revisionRow(now: Date): ProjectToolRevisionNew {
    const r = this.row;
    return {
      id: BaseEntity.newId(),
      tool_id: r.id,
      revision: r.revision,
      description: r.description,
      run: r.run,
      files: r.files,
      task_id: r.made_by_task,
      created_at: now,
    };
  }

  /** tool_keep의 답 */
  kept(changed: boolean): ToolKeptView {
    return new ToolKeptView(this.row, changed);
  }

  view(): ProjectToolView {
    return new ProjectToolView(this.row);
  }

  private static checked(body: ToolBody): ToolBody {
    const description = body.description.replace(/\s+/g, ' ').trim();
    const run = body.run.trim();
    if (description.length < 1 || description.length > ProjectTool.TEXT_MAX)
      throw new RuleViolation(`설명은 1~${ProjectTool.TEXT_MAX}자 한 줄이에요`);
    if (run.length < 1 || run.length > ProjectTool.TEXT_MAX || /[\r\n]/.test(run))
      throw new RuleViolation(`실행 명령은 1~${ProjectTool.TEXT_MAX}자 한 줄이에요`);
    return { description, run, files: body.files };
  }
}
